// The drawn screens answer clicks the way the product will.
for (const app of all("[data-account]")) {
  const find = (s) => app.querySelector(s)
  const modes = all("[data-mode]", app),
    reason = find("[data-reason]"),
    go = find("[data-do]"),
    why = find("[data-why]")
  if (!reason) continue
  let mode = "usage",
    done = false
  const show = () => {
    const usage = mode === "usage"
    for (const way of all("[data-way]", app)) way.classList.toggle("pick", way.dataset.way === mode)
    find("[data-from]").textContent = usage ? "usage" : "seats, nothing changes"
    go.textContent = done ? "Switched" : usage ? "Switch to usage" : "Stays on seats"
    go.disabled = done || !usage || reason.value.trim() === ""
    why.textContent = done
      ? "From 1 November."
      : !usage
        ? ""
        : go.disabled
          ? "Give a reason first."
          : "Takes effect on 1 November."
  }
  for (const b of modes)
    b.onclick = () => {
      if (done) return
      mode = b.dataset.mode
      press(modes, b)
      show()
    }
  reason.oninput = show
  go.onclick = () => {
    done = true
    const row = find("[data-log] li").cloneNode(true)
    row.querySelector("p").innerHTML = "<b>Priya Shah</b> switched seats to usage"
    row.querySelector("small").textContent = `just now · “${reason.value.trim()}”`
    find("[data-log]").prepend(row)
    reason.disabled = true
    show()
  }
}
for (const app of all("[data-limits]")) {
  const find = (s) => app.querySelector(s)
  const field = find("[data-field]"),
    save = find("[data-save]"),
    says = find("[data-says]"),
    rule = says.textContent
  const wanted = () => Number(field.value.replace(/[\s,.]/g, ""))
  field.oninput = () => {
    const fine = Number.isInteger(wanted()) && wanted() > 0
    save.disabled = !fine
    says.textContent = fine ? rule : "Enter a whole number, at least 1."
  }
  save.onclick = () => {
    const share = Math.round((121604 / wanted()) * 100)
    field.value = find("[data-limit]").textContent = wanted().toLocaleString("en-US")
    find("[data-share]").textContent = `${share} %`
    find("[data-meter] i").style.width = `${Math.min(100, share)}%`
    find("[data-meter]").classList.toggle("hot", share >= 80)
    find("[data-alert]").hidden = share < 80
    says.textContent = "Saved. The new limit applies within five minutes."
  }
}
