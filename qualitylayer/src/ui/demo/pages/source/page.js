const root = document.documentElement
const paint = (theme) => {
  root.dataset.theme = theme
}
paint(root.dataset.theme || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light"))
addEventListener("ql:artifact-mode", (event) => paint(event.detail.theme))
const all = (selector, from = document) => [...from.querySelectorAll(selector)]
const press = (buttons, on) => {
  for (const b of buttons) b.setAttribute("aria-pressed", String(b === on))
}
// A switch between the views of one section.
for (const group of all("[data-switch]")) {
  const buttons = all("button", group)
  const views = all(`[data-view^="${group.dataset.switch}:"]`)
  for (const button of buttons)
    button.onclick = () => {
      press(buttons, button)
      for (const view of views)
        view.hidden = view.dataset.view !== `${group.dataset.switch}:${button.dataset.to}`
    }
}
for (const box of all("[data-outline]"))
  box.onchange = () => document.body.classList.toggle("plain", !box.checked)
