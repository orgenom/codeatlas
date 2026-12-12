# Field guide: Vue

True of every Vue 3 app (written for Vue 3.3+ with `<script setup>`, vue-router 4, Pinia 2/3; Vue 2 differs where noted), and not something the survey can decide for you. A Nuxt app is a Vue app whose wiring is done by folder names: read the `nuxt` guide as well.

## How a Vue app is put together

- **A `.vue` file is one component in three blocks.** `<script setup>` is the logic (it runs once per instance), `<template>` is the markup, `<style>` the CSS. `<script src="./x.ts">` moves a block to another file: the survey reads that as a reference. Older code uses the Options API (`export default { data, methods }`) in the same file type.
- **One mount.** `createApp(App).use(router).use(pinia).mount("#app")` in `main.ts` is where the app starts, and each `.use(...)` installs something every component can then reach without importing it.
- **The route table is data.** `createRouter({ routes })` holds `{ path, component }` rows, usually in `router/index.ts`, with pages loaded lazily by `() => import("./views/X.vue")` (an import: the survey sees it). `router.beforeEach` is the guard every navigation passes: auth checks live there.
- **State lives in stores and composables.** A Pinia store is `defineStore("id", ...)` and is used by calling `useXStore()`. A composable is a `useX()` function that holds reactive state. Both are imported like any module, so `refs` shows who uses them. They are usually the hubs.
- **Data flows down, events flow up.** A parent passes props; a child calls `emit("saved")` and the parent listens with `@saved`. `v-model` is both at once.

## Entry points

- The mount (`spa-mount`), the router (`router`) and the global guard (`route-guard`). In a Vite app the first two come from the vite pack, with the HTML page that loads the entry module.
- `onMounted`, `watch`, `setup` and the template's `@click` handlers are called by Vue. They are steps in a flow, not entries.

## Links a regex cannot see

- Components registered globally (`app.component("BaseButton", ...)`, or a plugin such as `unplugin-vue-components`) and used in templates with no import. Kebab-case tags (`<base-button>`) for PascalCase components.
- `provide("key", value)` in an ancestor and `inject("key")` far below. `app.config.globalProperties`, `$router`, `$store`.
- `emit` to whichever parent listens, an event bus (`mitt`), and a store changed in one component and watched in another.
- Routes generated from files (`unplugin-vue-router`, `vite-plugin-pages`), child route paths written without a leading `/`, and named routes (`router.push({ name: "user" })`).

## Story skeleton

Visitor opens the URL -> the entry module mounts the app with router and stores -> the global guard runs -> the router picks the page component (loading its chunk) -> the page's `setup` asks a store or composable for data -> HTTP call to the backend -> reactive state changes -> the template renders again. A click calls a handler -> store action -> HTTP call -> state -> render. An `emit` carries the result up to the parent.

## Traps

- Do not make an entity per component. Group by feature folder (`views`, `components`, `stores`, `composables`, `api`) and name the router, the stores and the API client.
- A store imported by forty components is a hub, not forty relationships worth telling: tag it and describe the two or three flows through it.
- The app and its backend are separate units. Draw the HTTP call as a link out, with the path as its label.
- Vue 2 apps mount with `new Vue({ render }).$mount("#app")` and use Vuex (`this.$store.dispatch("x")`, a string): neither is detected.
