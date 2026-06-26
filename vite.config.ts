/**
 * Copyright (C) 2023 Zuoqiu Yingyi
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import { defineConfig, UserConfig } from "vite";
import viteShareConfig from "./vite.share.config";
import vitePluginConfig from "./vite.plugin.config";
import viteIframesConfig from "./vite.iframes.config";

import livereload from "rollup-plugin-livereload";
import fg from 'fast-glob';

import deepmerge from "deepmerge";

const env = process.env;
const isSrcmap = env.VITE_SOURCEMAP === 'inline';
const isDev = env.NODE_ENV === 'development';

const outputDir = isDev ? "dev" : "dist";

console.log("isDev=>", isDev);
console.log("isSrcmap=>", isSrcmap);
console.log("outputDir=>", outputDir);

/**
 * 依赖更新时进行处理
 * monaco-editor: 移除 node_modules/monaco-editor/min/vs/*.js 中的 //# sourceMappingURL
 * streamsaver: public/libs/streamsaver/mitm.html
 *   - `const swReg = swRegs.find(sw => sw.scope.endsWith("/libs/streamsaver/"))`
 *   - 避免与 service-worker.js 冲突
 */

// REF: https://cn.vitejs.dev/config/#conditional-config
export default defineConfig(async env => {
    var config: UserConfig;
    // console.log(env);

    switch (env.mode) {
        case "iframes":
            config = deepmerge.all([viteShareConfig, viteIframesConfig]);
            break;

        case "plugin":
        default:
            config = deepmerge.all([viteShareConfig, vitePluginConfig]);
            break;
    }

    // Override build options based on env
    config.build = config.build || {};
    config.build.outDir = outputDir;
    config.build.sourcemap = isSrcmap ? 'inline' : false;

    // Inject DEV_MODE for runtime checks
    config.define = {
        ...config.define,
        "process.env.DEV_MODE": JSON.stringify(isDev),
        "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV)
    };

    // Dev / prod specific rollup plugins
    if (!config.build.rollupOptions) config.build.rollupOptions = {};
    if (!config.build.rollupOptions.plugins) config.build.rollupOptions.plugins = [];

    if (isDev) {
        config.build.rollupOptions.plugins.push(
            livereload(outputDir),
            {
                name: 'watch-external',
                async buildStart() {
                    const files = await fg([
                        'public/i18n/**',
                        'public/plugin.json',
                        './README*.md',
                    ]);
                    for (let file of files) {
                        this.addWatchFile(file);
                    }
                }
            }
        );
    } else {
        // Production: clean up i18n yaml/md files from dist
        config.build.rollupOptions.plugins.push(
            cleanupDistFiles({
                patterns: ['i18n/*.yaml', 'i18n/*.md'],
                distDir: outputDir
            })
        );
    }

    // console.log(config);
    return config;
});


/**
 * Clean up some dist files after compiled
 * @author frostime
 * @param options:
 * @returns
 */
function cleanupDistFiles(options: { patterns: string[], distDir: string }) {
    const {
        patterns,
        distDir
    } = options;

    return {
        name: 'rollup-plugin-cleanup',
        enforce: 'post',
        writeBundle: {
            sequential: true,
            order: 'post' as 'post',
            async handler() {
                const fg = await import('fast-glob');
                const fs = await import('fs');

                const distPatterns = patterns.map(pat => `${distDir}/${pat}`);
                console.debug('Cleanup searching patterns:', distPatterns);

                const files = await fg.default(distPatterns, {
                    dot: true,
                    absolute: true,
                    onlyFiles: false
                });

                for (const file of files) {
                    try {
                        if (fs.default.existsSync(file)) {
                            const stat = fs.default.statSync(file);
                            if (stat.isDirectory()) {
                                fs.default.rmSync(file, { recursive: true });
                            } else {
                                fs.default.unlinkSync(file);
                            }
                            console.log(`Cleaned up: ${file}`);
                        }
                    } catch (error) {
                        console.error(`Failed to clean up ${file}:`, error);
                    }
                }
            }
        }
    };
}
