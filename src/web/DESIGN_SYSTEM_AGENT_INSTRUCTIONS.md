# Widget design system

How the widgets in `src/web/src` are styled today, and the rules for new UI.

- Components come from `@apify/ui-library` (`Box`, `Text`, `Heading`, `Message`, ...). Don't re-implement one it has; the widgets' own components (`components/`, `pages/`) are imported by relative path.
- Two styling layers coexist. Tailwind utility classes, combined with `cn` (`utils/cn.ts`), handle layout (`WidgetLayout.tsx`). styled-components with `theme` from `@apify/ui-library` handle color, spacing, radius and shadow (`ActorSearch.skeleton.tsx`, `ActorCard.tsx`).
- Colors, spacing, radius and shadow come from `theme.color.*`, `theme.space.*`, `theme.radius.*` and `theme.shadow.*`, never hex or arbitrary pixel values. Round an off-scale value to the nearest token.
- Use semantic color properties (`text`, `textMuted`, `background`, `action`, `actionHover`, `border`, `icon`) and the hover and active variants for interactive states.
- Typography goes through the `Text` and `Heading` components, not raw font properties.
- styled-components props that must not reach the DOM take a `$` prefix (`$isDetail`).

`tsc -p src/web/tsconfig.json` would catch a theme property that does not exist, but no CI job runs it, and it reports 2 errors at 7b897cb.
