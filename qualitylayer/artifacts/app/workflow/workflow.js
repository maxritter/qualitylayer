// The viewer's theme, and the switches that show one picture of a set.
const root = document.documentElement
root.dataset.theme ||= matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
addEventListener("ql:artifact-mode", (event) => {
  root.dataset.theme = event.detail.theme
})
for (const button of document.querySelectorAll("[data-show]"))
  button.addEventListener("click", () => {
    const [set] = button.dataset.show.split(":")
    for (const other of document.querySelectorAll(`[data-show^="${set}:"]`))
      other.setAttribute("aria-pressed", String(other === button))
    for (const view of document.querySelectorAll(`[data-view^="${set}:"]`))
      view.hidden = view.dataset.view !== button.dataset.show
  })
