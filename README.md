# 轻清单 · 轻量级待办事项应用

一个零依赖、纯原生的网页待办事项（To-Do）应用，界面简洁，数据保存在浏览器本地。

## 功能

- 添加 / 删除待办事项
- 一键勾选完成，支持划线样式
- 统计总事项与已完成数量
- 一键清除已完成事项
- 数据通过 `localStorage` 持久化，刷新不丢失

## 快速开始

无需安装任何依赖，直接用浏览器打开 `index.html` 即可使用。

也可以启动一个本地服务器：

```bash
# 任选其一
python3 -m http.server 8000
npx serve .
```

然后访问 http://localhost:8000

## 技术栈

- HTML5
- CSS3（Flex 布局、渐变背景）
- 原生 JavaScript（无框架、无构建步骤）

## 项目结构

```
todo-app/
├── index.html   # 页面结构
├── style.css    # 样式
├── app.js       # 交互逻辑
└── README.md
```

## 许可证

MIT License，详见 [LICENSE](LICENSE)。
