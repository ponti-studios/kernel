---
name: kernel-dev-react-native
description: "Expo/RN screens, native deps, mobile performance."
license: MIT
---

## Definition of done

- Mobile feature follows Expo-based project boundaries
- Navigation and route ownership are correct
- Native dependencies are placed in the correct app layer
- Performance-sensitive UI follows the required mobile rules

Enforce the mobile implementation contract for this project. This skill exists to stop the LLM from choosing the wrong mobile stack path, placing native dependencies in the wrong layer, or writing mobile UI that violates the required performance and navigation rules.

## Non-Negotiables

- Expo is the default mobile runtime and workflow.
- Expo Router owns route and navigation structure.
- Native dependencies stay in the app layer, not shared packages.
- Performance-sensitive mobile UI must use the approved primitives for lists, animation, and gestures.
- Shared code must not accidentally depend on native-only app context unless that boundary is explicit.

Forbidden behavior:

- Do not introduce React Native CLI or ad hoc native workflow when the Expo workflow is the project contract.
- Do not place native dependencies in shared packages.
- Do not use the wrong list, animation, or interaction primitive when the project has an approved one.
- Do not hide app-only native dependencies behind "shared" abstractions that break portability.

## Boundary Rules

Use this layering model:

- mobile app routes and screens own navigation, app wiring, and device-specific orchestration
- reusable mobile UI components own rendering and interaction
- shared cross-platform code stays free of app-only native dependencies unless explicitly designed for that boundary
- native integrations belong in the mobile app layer or a clearly app-owned mobile package

If a module requires Expo plugins, device APIs, or native runtime assumptions, do not treat it as generic shared UI.

## Navigation And Route Rules

- Routes belong in the Expo Router `app/` structure.
- Screen ownership, stacks, tabs, and modal structure should follow Expo Router conventions instead of ad hoc navigators.
- Route files should not become dumping grounds for unrelated utilities, types, or business logic.
- Mobile navigation decisions should follow the documented route structure and navigation references for the project.

## Performance Rules

Enforce the required performance defaults:

- long or dynamic lists use the approved high-performance list primitive
- animation uses the approved animation stack and GPU-friendly properties
- gesture-driven interactions use the approved gesture stack
- expensive work stays out of render paths and list items
- mobile state should not create avoidable re-render churn

See the performance references for concrete list, animation, and rendering patterns.

## Monorepo And Native Dependency Rules

- Keep `react-native-*`, Expo modules, and other native dependencies in the mobile app package or an explicitly mobile-owned package.
- Enforce a single version of mobile/native dependencies across the monorepo.
- Shared packages should not directly depend on app-only native runtime behavior unless that is the package's explicit purpose.
- Fonts, plugins, and native configuration should follow the Expo-approved configuration path rather than manual ad hoc setup.

## References

Load only the references for the task at hand. For any performance work, start with [performance.md](references/performance.md) (priority-ordered overview), then load its topic references below:

- **Routing & navigation**: [expo-route-structure.md](references/expo-route-structure.md), [navigation.md](references/navigation.md), [navigation-native-navigators.md](references/navigation-native-navigators.md), [expo-tabs.md](references/expo-tabs.md), [expo-search.md](references/expo-search.md), [expo-form-sheet.md](references/expo-form-sheet.md), [expo-toolbar-and-headers.md](references/expo-toolbar-and-headers.md), [expo-zoom-transitions.md](references/expo-zoom-transitions.md)
- **Lists & scroll performance**: [js-lists-flatlist-flashlist.md](references/js-lists-flatlist-flashlist.md), [list-performance-virtualize.md](references/list-performance-virtualize.md), [list-performance-item-memo.md](references/list-performance-item-memo.md), [list-performance-item-types.md](references/list-performance-item-types.md), [list-performance-item-expensive.md](references/list-performance-item-expensive.md), [list-performance-callbacks.md](references/list-performance-callbacks.md), [list-performance-function-references.md](references/list-performance-function-references.md), [list-performance-inline-objects.md](references/list-performance-inline-objects.md), [list-performance-images.md](references/list-performance-images.md)
- **Animation & gestures**: [animation-derived-value.md](references/animation-derived-value.md), [animation-gesture-detector-press.md](references/animation-gesture-detector-press.md), [animation-gpu-properties.md](references/animation-gpu-properties.md), [js-animations-reanimated.md](references/js-animations-reanimated.md), [react-compiler-reanimated-shared-values.md](references/react-compiler-reanimated-shared-values.md), [expo-animations.md](references/expo-animations.md)
- **State & re-render control**: [state-ground-truth.md](references/state-ground-truth.md), [react-state-minimize.md](references/react-state-minimize.md), [react-state-dispatcher.md](references/react-state-dispatcher.md), [react-state-fallback.md](references/react-state-fallback.md), [js-atomic-state.md](references/js-atomic-state.md), [js-concurrent-react.md](references/js-concurrent-react.md), [js-uncontrolled-components.md](references/js-uncontrolled-components.md), [scroll-position-no-state.md](references/scroll-position-no-state.md)
- **Rendering rules**: [rendering-text-in-text-component.md](references/rendering-text-in-text-component.md), [rendering-no-falsy-and.md](references/rendering-no-falsy-and.md)
- **React Compiler**: [js-react-compiler.md](references/js-react-compiler.md), [react-compiler-destructure-functions.md](references/react-compiler-destructure-functions.md)
- **UI primitives & design system**: [ui-pressable.md](references/ui-pressable.md), [ui-menus.md](references/ui-menus.md), [ui-styling.md](references/ui-styling.md), [ui-measure-views.md](references/ui-measure-views.md), [ui-image-gallery.md](references/ui-image-gallery.md), [ui-expo-image.md](references/ui-expo-image.md), [ui-native-modals.md](references/ui-native-modals.md), [ui-safe-area-scroll.md](references/ui-safe-area-scroll.md), [ui-scrollview-content-inset.md](references/ui-scrollview-content-inset.md), [design-system-compound-components.md](references/design-system-compound-components.md), [imports-design-system-folder.md](references/imports-design-system-folder.md), [expo-controls.md](references/expo-controls.md), [expo-gradients.md](references/expo-gradients.md)
- **Media, icons, effects, storage**: [expo-icons.md](references/expo-icons.md), [expo-media.md](references/expo-media.md), [expo-visual-effects.md](references/expo-visual-effects.md), [expo-webgpu-three.md](references/expo-webgpu-three.md), [expo-storage.md](references/expo-storage.md)
- **Native modules & platform config**: [native-platform-setup.md](references/native-platform-setup.md), [native-threading-model.md](references/native-threading-model.md), [native-turbo-modules.md](references/native-turbo-modules.md), [native-view-flattening.md](references/native-view-flattening.md), [native-sdks-over-polyfills.md](references/native-sdks-over-polyfills.md), [native-android-16kb-alignment.md](references/native-android-16kb-alignment.md), [monorepo-native-deps-in-app.md](references/monorepo-native-deps-in-app.md), [monorepo-single-dependency-versions.md](references/monorepo-single-dependency-versions.md), [fonts-config-plugin.md](references/fonts-config-plugin.md)
- **Profiling & memory**: [js-profile-react.md](references/js-profile-react.md), [js-measure-fps.md](references/js-measure-fps.md), [native-profiling.md](references/native-profiling.md), [native-measure-tti.md](references/native-measure-tti.md), [native-memory-leaks.md](references/native-memory-leaks.md), [native-memory-patterns.md](references/native-memory-patterns.md), [js-memory-leaks.md](references/js-memory-leaks.md)
- **Bundle size & startup**: [bundle-analyze-app.md](references/bundle-analyze-app.md), [bundle-analyze-js.md](references/bundle-analyze-js.md), [bundle-barrel-exports.md](references/bundle-barrel-exports.md), [bundle-code-splitting.md](references/bundle-code-splitting.md), [bundle-tree-shaking.md](references/bundle-tree-shaking.md), [bundle-library-size.md](references/bundle-library-size.md), [bundle-native-assets.md](references/bundle-native-assets.md), [bundle-r8-android.md](references/bundle-r8-android.md), [bundle-hermes-mmap.md](references/bundle-hermes-mmap.md), [js-hoist-intl.md](references/js-hoist-intl.md)

## Guardrails

- Never optimize for code reuse by breaking the native/shared boundary.
- Never choose convenience over mobile performance for list-heavy or animation-heavy UI.
- Never move device-specific assumptions into supposedly generic shared code.
- Never bypass the documented Expo routing and navigation structure just because a one-off solution seems faster.
- Never add a native dependency without deciding which layer owns it.
