# Gitee Project Workbench Onboarding Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Move the four Gitee setup steps into the project overview panel, keep the sidebar work-item browser empty until setup completes, and show Gitee project navigation only in the ready workbench.

**Architecture:** Keep `gitee-workbench` registered as the stable setup/recovery panel and rely on the existing store to select it before setup. Register the repository and knowledge panels and their sidebar links while the store is in `workbench`, then dispose them during setup and recovery. Add four-step progress to the existing `SetupViews` page and keep using DSH's `directory.browser` Factory for local folder selection.

**Tech Stack:** React 19, TypeScript, Cordis, DSH UI Slots, DSH Workspace and layout clients, Vitest, Testing Library.

---

### Task 1: Present setup progress in the overview panel

**Files:**

- Modify: `web/src/client/SetupViews.tsx`
- Modify: `web/src/client/SetupViews.module.css`
- Modify: `web/src/client/WorkbenchPage.tsx`
- Test: `web/tests/workbench.spec.tsx`

1. Add a four-item setup progress list to each onboarding and recovery state. Map OAuth and booting to step 1, enterprise selection to step 2, token and project selection to step 3, and directory binding or recovery to step 4.
2. Keep the onboarding page in the existing overview main slot. Keep the existing DSH directory picker Factory and its callback lifecycle.
3. Assert the progress list appears with the setup form and that the work-item browser is absent until the project is ready.

### Task 2: Limit Gitee workbench navigation to the ready phase

**Files:**

- Modify: `web/src/client/index.ts`
- Modify: `web/src/client/GiteeSidebar.tsx`
- Modify: `web/src/client/GiteeSidebar.module.css`
- Test: `web/tests/workbench.spec.tsx`

1. Keep the project overview main slot and its navigation entry registered during setup.
2. Register repository and knowledge main slots, their navigation entries, and the repository count only while the store is in `workbench`.
3. Unregister those contributions on return to setup or recovery. Preserve the DSH sidebar, native settings, plugin panels and existing shell overlays.
4. Remove Gitee's setup stepper and its obsolete styles from the Workspace browser occupant.
5. Assert the slot registry reflects setup and workbench phases and clears its Gitee workbench contributions after logout.

### Task 3: Align design and flow documentation

**Files:**

- Modify: `README.md`
- Modify: `web/README.md`
- Modify: `docs/pre-workbench-onboarding-design.md`
- Modify: `docs/sidebar-slot-design.md`
- Modify: `docs/sidebar-slot-implementation-plan.md`
- Modify: `docs/web-flow-and-host-api.md`

Document the existing overview main panel as the setup/recovery page. State when the Gitee side panel entries appear, retain the native DSH slot boundaries, and record that `shell.overlay` remains for token and settings dialogs.

### Task 4: Verify behavior and deliver built UI

Run these from the repository root with the configured Node.js 24 binary first in `PATH`:

```bash
npm test --prefix web
npm run typecheck --prefix web
npm run build --prefix web
```

Inspect the Gitee repository diff and status. Leave any pre-existing untracked or generated files in the sibling DSH checkout untouched.
