import {
  AuthResponseSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
} from '@asistente-compras/shared';
import { useState, type SyntheticEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { apiJson, errorMessage } from '@/lib/api/client';
import { useSession } from '@/stores/session';
import { safeNext } from './safe-next';

export function LoginPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const setSession = useSession((state) => state.setSession);

  const onSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const schema = mode === 'login' ? LoginRequestSchema : RegisterRequestSchema;
    const parsed = schema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Revisa los datos.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      const body = await apiJson(`/auth/${mode}`, AuthResponseSchema, {
        method: 'POST',
        json: parsed.data,
      });
      setSession(body.accessToken, body.user);
      void navigate(safeNext(params.get('next')), { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="mx-auto flex max-w-sm flex-col gap-4">
      <h1 className="text-xl font-semibold">
        {mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}
      </h1>
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        {mode === 'register' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="name">Nombre (opcional)</Label>
            <Input id="name" name="name" autoComplete="name" />
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="email">Correo</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="password">Contraseña</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {mode === 'login' ? 'Entrar' : 'Crear cuenta'}
        </Button>
      </form>
      <Button
        variant="link"
        className="self-start px-0"
        onClick={() => {
          setError(null);
          setMode(mode === 'login' ? 'register' : 'login');
        }}
      >
        {mode === 'login' ? '¿No tienes cuenta? Créala' : '¿Ya tienes cuenta? Inicia sesión'}
      </Button>
    </section>
  );
}
