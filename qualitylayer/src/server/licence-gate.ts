// Which requests need a licence. Reading never does, whatever it reads. A request that changes
// something does, unless it stands below: a new route is work until somebody decides otherwise.

const OPEN_WRITES: readonly RegExp[] = [
  // Settings, this computer, other computers and lessons.
  /^\/api\/(?:config|instructions|subagents)$/,
  /^\/api\/(?:machines|automations|memory|makekit)(?:\/|$)/,
  /^\/api\/(?:server\/restart|disk-use\/reveal)$/,
  /^\/api\/projects\/(?:folders(?:\/[a-z]+)?|order|look\/[^/]+|[^/]+\/reveal)$/,
  // Factories and components: written, checked and previewed here, never run.
  /^\/api\/(?:factories|components)\/.+/,
  // Reading a page tells the server so, opens it elsewhere or takes it along.
  /^\/api\/export$/,
  /^\/api\/(?:tasks|projects)\/[^/]+\/(?:artifacts\/[^/]+\/share|share\/[^/]+)(?:\/file)?$/,
  // Looking at what a shared page holds; opening it is work.
  /^\/api\/shared\/preview$/,
  /^\/api\/interaction\/shell\/notifications\/clear$/,
  /^\/api\/tasks\/[^/]+\/(?:viewing|open|title)$/,
  /^\/api\/(?:tasks|projects)\/[^/]+\/artifacts\/[^/]+\/(?:open|selection)$/,
  /^\/api\/agent-runs\/[^/]+\/conversation\/closed$/,
  // Stopping: `control` itself asks for a licence for everything but a stop.
  /^\/api\/agent-runs\/[^/]+\/control$/,
  /^\/api\/(?:agent-sessions\/stop-idle|schedules\/cancel|limits\/resume\/cancel)$/,
  /^\/api\/(?:agent-sessions\/command\/stop(?:-idle)?|schedules\/command\/cancel)$/,
  // Another computer asks what became of the work it sent here.
  /^\/api\/board\/remote-status$/,
]

export const requestNeedsLicence = (method: string, path: string): boolean =>
  method !== "GET" && method !== "HEAD" && !OPEN_WRITES.some((open) => open.test(path))
