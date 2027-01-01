// The drawn screens answer clicks the way the product will.
for (const app of all("[data-orders]")) {
  const buttons = all("[data-show]", app.closest("section") ?? document)
  for (const b of buttons)
    b.onclick = () => {
      press(buttons, b)
      for (const order of all("[data-order]", app))
        order.hidden = order.dataset.order !== b.dataset.show
    }
  for (const ask of all("[data-ask]", app))
    ask.onclick = () => {
      const steps = ask.closest(".track").querySelector("ol")
      steps.querySelector("[data-asked]")?.remove()
      const row = steps.lastElementChild.cloneNode(true)
      row.dataset.asked = ""
      row.classList.toggle("bad", "trouble" in ask.dataset)
      row.querySelector("time").textContent = "just now"
      row.querySelector("span").textContent = ask.dataset.ask
      steps.append(row)
    }
}
// What the customer sees follows what the bank does: a button beside the screen, or Cancel on it.
for (const app of all("[data-pending]")) {
  const buttons = all("[data-bank]", app.closest("section") ?? document)
  const cancel = app.querySelector("[data-cancel]")
  const show = (what) => {
    for (const view of all("[data-when]", app)) view.hidden = view.dataset.when !== what
    press(
      buttons,
      buttons.find((b) => b.dataset.bank === what),
    )
    cancel.hidden = what === "cancel" || what === "late" || what === "paid"
  }
  for (const b of buttons) b.onclick = () => show(b.dataset.bank)
  cancel.onclick = () => show("cancel")
}
