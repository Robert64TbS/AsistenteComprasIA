import { ApiErrorResponseSchema, AuthResponseSchema } from '@asistente-compras/shared';
import type { z } from 'zod';
import { useSession } from '@/stores/session';

export const API_BASE = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api/v1`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const parsed = ApiErrorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      return new ApiError(response.status, parsed.data.code, parsed.data.message);
    }
  } catch {
    // Cuerpo vacío o no JSON: se usa el mensaje genérico.
  }
  return new ApiError(response.status, 'HTTP_ERROR', 'No pudimos completar la operación.');
}

let refreshing: Promise<boolean> | null = null;

/** Pide un access token nuevo con la cookie de refresh. Una sola petición a la vez. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        useSession.getState().clear();
        return false;
      }
      const body = AuthResponseSchema.parse(await response.json());
      useSession.getState().setSession(body.accessToken, body.user);
      return true;
    } catch {
      useSession.getState().clear();
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export interface ApiRequest extends Omit<RequestInit, 'body'> {
  json?: unknown;
}

/** `fetch` a la API con el token; ante un 401 renueva la sesión una vez y reintenta. */
export async function apiFetch(path: string, init: ApiRequest = {}): Promise<Response> {
  const send = () => {
    const headers = new Headers(init.headers);
    const token = useSession.getState().accessToken;
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    return fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      credentials: 'include',
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
  };
  let response = await send();
  if (response.status === 401 && useSession.getState().accessToken && (await refreshSession())) {
    response = await send();
  }
  if (!response.ok) throw await toApiError(response);
  return response;
}

/** Igual que `apiFetch`, pero valida la respuesta con zod (nunca se confía en la forma). */
export async function apiJson<T>(
  path: string,
  schema: z.ZodType<T>,
  init: ApiRequest = {},
): Promise<T> {
  const response = await apiFetch(path, init);
  return schema.parse(await response.json());
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Algo salió mal. Intenta de nuevo en un momento.';
}
