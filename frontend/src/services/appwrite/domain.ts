import { ensureAppwriteSession, getAppwriteRuntime } from './client'

type DomainResponse<T> = { data: T }

async function invoke<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const runtime = getAppwriteRuntime()
  const functionId = import.meta.env.VITE_APPWRITE_FUNCTION_ID?.trim()
  if (!runtime || !functionId) {
    throw new Error('Appwrite domain API is not configured. Check the dashboard Function ID.')
  }

  await ensureAppwriteSession()
  const execution = await runtime.functions.createExecution({
    functionId,
    body: JSON.stringify({ action, ...payload }),
    async: false,
    path: '/',
    method: 'POST',
  })

  let result: any = {}
  try {
    result = execution.responseBody ? JSON.parse(execution.responseBody) : {}
  } catch {
    throw new Error('Appwrite domain API returned an invalid response.')
  }

  if (Number(execution.statusCode) >= 400 || result.ok === false) {
    const failure = new Error(result.message || result.code || `Appwrite request failed (${execution.statusCode})`)
    Object.assign(failure, { code: result.code, status: execution.statusCode, response: result })
    throw failure
  }
  return result as T
}

export const maintenanceApi = {
  getAlerts: async (rigId?: string): Promise<DomainResponse<any[]>> => {
    const result = await invoke<{ rows: any[] }>('maintenance.alerts.list', { rigId })
    return { data: result.rows ?? [] }
  },
  createAlert: async (data: Record<string, unknown>): Promise<DomainResponse<any>> => {
    const result = await invoke<{ alert: any }>('maintenance.alerts.create', data)
    return { data: result.alert }
  },
  getSchedule: async (rigId?: string): Promise<DomainResponse<any[]>> => {
    const result = await invoke<{ rows: any[] }>('maintenance.schedules.list', { rigId })
    return { data: result.rows ?? [] }
  },
  createSchedule: async (data: Record<string, unknown>): Promise<DomainResponse<any>> => {
    const result = await invoke<{ schedule: any }>('maintenance.schedules.create', data)
    return { data: result.schedule }
  },
  updateSchedule: async (scheduleId: string, data: Record<string, unknown>): Promise<DomainResponse<any>> => {
    const result = await invoke<{ schedule: any }>('maintenance.schedules.update', { scheduleId, data })
    return { data: result.schedule }
  },
  deleteSchedule: async (scheduleId: string): Promise<DomainResponse<any>> => {
    const result = await invoke('maintenance.schedules.delete', { scheduleId })
    return { data: result }
  },
}

export const predictionsApi = {
  predictRULAuto: async (rigId: string, lookbackHours = 24, modelType = 'lstm') => ({
    data: await invoke('predictions.rul', { rigId, lookbackHours, modelType }),
  }),
  getHistory: async (rigId: string) => {
    const result = await invoke<{ rows: any[] }>('predictions.history.list', { rigId })
    return result.rows ?? []
  },
}

export const reportingApi = {
  performance: (rigId: string, startTime?: string, endTime?: string) =>
    invoke('reporting.performance', { rigId, startTime, endTime }),
  trends: (rigId: string, startTime: string, endTime: string, parameter: string, timeBucket: string) =>
    invoke('reporting.trends', { rigId, startTime, endTime, parameter, timeBucket }),
  safety: (rigId: string, startTime?: string, endTime?: string) =>
    invoke('reporting.safety', { rigId, startTime, endTime }),
  cost: (rigId: string, startTime?: string, endTime?: string) =>
    invoke('reporting.cost', { rigId, startTime, endTime }),
}

export const mlopsApi = {
  listModels: async () => (await invoke<{ rows: any[] }>('mlops.models.list')).rows ?? [],
  registerModel: (payload: Record<string, unknown>) => invoke('mlops.models.register', payload),
  promoteModel: (modelId: string, stage: string) => invoke('mlops.models.promote', { modelId, stage }),
  listRuns: async () => (await invoke<{ rows: any[] }>('mlops.runs.list')).rows ?? [],
  requestTraining: (payload: Record<string, unknown>) => invoke('mlops.training.request', payload),
}
