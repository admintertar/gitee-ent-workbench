# 工作项会话样式备份

`GiteeSidebar.before-compact.tsx` 和 `GiteeSidebar.before-compact.module.css` 保存了紧凑布局调整前的侧栏组件与样式。

需要恢复时，在仓库根目录执行：

```sh
cp docs/backups/GiteeSidebar.before-compact.tsx web/src/client/GiteeSidebar.tsx
cp docs/backups/GiteeSidebar.before-compact.module.css web/src/client/GiteeSidebar.module.css
```

这会恢复备份时的完整侧栏组件和样式文件。
