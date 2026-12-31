## 1. Workspace navigation

- [x] 1.1 Cover path parsing and compatibility in workspace route tests.
- [x] 1.2 Check visit restoration and editor safety in Chromium and WebKit.
- [x] 1.3 Check direct embedded navigation, update the guide and run repository checks.

`tests/client/workspaceRoute.test.ts` covers canonical paths and old bookmarks.
`e2e/workspace-routes.spec.ts` checks all three scenarios, including the Report to Day round trip and a dirty draft, in Chromium and WebKit.
`tests/server/embedded-client.test.ts` exercises nested paths in the embedded shell.
