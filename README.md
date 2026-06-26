# HZ-syplugin-monaco-editor

> 本插件基于 [Zuoqiu-Yingyi/siyuan-plugin-monaco-editor](https://github.com/Zuoqiu-Yingyi/siyuan-plugin-monaco-editor) 修改而来。
>
> 如果你喜欢本插件，请打赏原作者, 而不是我：
> - [爱发电](https://afdian.net/a/zuoqiu)
> - [Ko-fi](https://ko-fi.com/zuoqiu)
> 
> 写给 Zuoqiu-Yingyi, 感谢开源, 侵删

## 用户指南

[简体中文](./public/README_zh_CN.md)

## 开发者指南

### 发布步骤

1. 更新 `package.json` 和 `public/plugin.json` 中的版本号，然后提交变更。
2. 从 `dev` 分支向 `main` 分支创建合并请求（Pull Request）。
3. 合并该合并请求。
4. 等待 CD 工作流 `release-please.yml` 完成，它会自动创建一个 *发布合并请求*。
5. 合并该 *发布合并请求*，它会根据当前 [更新日志](./CHANGELOG.md) 创建一个新的 *预发布* 以及一个遵循 [语义化版本](https://semver.org/) 的 *标签*。
6. 等待 CD 工作流 `build.yml` 完成，它会将构建产物更新到 `publish` 分支。

## CHANGELOG

[CHANGE LOG](./CHANGELOG.md)
