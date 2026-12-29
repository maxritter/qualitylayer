import { useEffect, useState } from "react"
import { sharedValue } from "../hooks.ts"
import { machineFrame } from "./framed.ts"
import { machineHash, machineRouteOf, useMachines } from "./machines-api.ts"
import { fromParent, type RelayMachine, type Theme, toParent } from "./relay.ts"

/** The switcher as a page draws it: every machine, this computer first, and which one is chosen. */
export type SwitchView = {
  /** `this`, or a machine's id. */
  chosen: string
  machines: RelayMachine[]
}

export const THIS = "this"

const framedList = sharedValue<SwitchView | null>(null)
const framedTheme = sharedValue<Theme | null>(null)

export const useHostTheme = (): Theme | null => framedTheme.use()

export function useFramedMachines(announce = false): void {
  useEffect(() => {
    const frame = machineFrame()
    if (frame === null) return
    const heard = (event: MessageEvent) => {
      if (event.origin !== frame.parent) return
      const said = fromParent(event, frame.parent)
      if (said?.type !== "machines") return
      framedList.set({ chosen: said.chosen, machines: said.machines })
      if (said.theme !== undefined) framedTheme.set(said.theme)
      if (announce) toParent({ ql: 1, type: "waiting", needsYou: 0, badge: 0 })
    }
    window.addEventListener("message", heard)
    if (announce) toParent({ ql: 1, type: "waiting", needsYou: 0, badge: 0 })
    return () => window.removeEventListener("message", heard)
  }, [announce])
}

export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener("hashchange", on)
    return () => window.removeEventListener("hashchange", on)
  }, [])
  return hash
}

export function viewOf(
  machines: ReturnType<typeof useMachines>,
  chosenId: string | null,
  waiting: number,
): SwitchView | null {
  if (machines.machines === null || machines.machines.length === 0) return null
  const listed = machines.machines
  return {
    chosen: chosenId !== null && listed.some((one) => one.id === chosenId) ? chosenId : THIS,
    machines: [
      { id: THIS, name: "This computer", state: "connected", needsYou: waiting },
      ...listed.map((one) => ({
        id: one.id,
        name: one.name,
        state: one.state,
        needsYou: machines.needsYou[one.id] ?? 0,
      })),
    ],
  }
}

export function useSwitchView(waiting: number, announce = false): SwitchView | null {
  const own = useMachines()
  const hash = useHash()
  const sent = framedList.use()
  useFramedMachines(announce)
  if (machineFrame() !== null) return sent
  return viewOf(own, machineRouteOf(hash)?.id ?? null, waiting)
}

export const isConnected = (one: RelayMachine) => one.state === "connected"
const needsPerson = (one: RelayMachine) => one.state === "needs-you" || one.state === "unknown-host"

export const waitingElsewhere = (view: SwitchView): number =>
  view.machines
    .filter((one) => one.id !== view.chosen && isConnected(one))
    .reduce((sum, one) => sum + one.needsYou, 0)

export const needsSignIn = (view: SwitchView): boolean =>
  view.machines.some((one) => one.id !== view.chosen && needsPerson(one))

export const chosenName = (view: SwitchView): string =>
  view.machines.find((one) => one.id === view.chosen)?.name ?? "This computer"

const addAsked = sharedValue(false)
export const clearAddRequest = (): void => addAsked.set(false)
export const useAddRequested = addAsked.use

const menuAsked = sharedValue(false)
export const requestMenu = (): void => menuAsked.set(true)
export const takeMenuRequest = (): boolean => {
  const asked = menuAsked.get()
  if (asked) menuAsked.set(false)
  return asked
}

export function switchActions() {
  const framed = machineFrame() !== null
  return {
    choose(id: string) {
      if (framed) toParent({ ql: 1, type: "switch", to: id })
      else window.location.hash = id === THIS ? "#/" : machineHash(id)
    },
    add() {
      if (framed) return void toParent({ ql: 1, type: "add" })
      if (machineRouteOf(window.location.hash) !== null) window.location.hash = "#/"
      addAsked.set(true)
    },
    openMachines() {
      if (framed) toParent({ ql: 1, type: "open-machines" })
      else window.location.hash = "#/settings/machines"
    },
  }
}

export function useSwitcherShown(): void {
  useEffect(() => {
    if (machineFrame() === null) return
    toParent({ ql: 1, type: "switcher", shown: true })
    return () => {
      toParent({ ql: 1, type: "switcher", shown: false })
    }
  }, [])
}
