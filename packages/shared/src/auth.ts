import { z } from 'zod';

/** Contratos de autenticación: los usa el formulario de la web y la API los valida con zod (A9). */

export const EmailSchema = z.email('El correo no es válido').max(254).trim().toLowerCase();

export const PasswordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña no puede superar los 128 caracteres');

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  name: z.string().trim().min(1).max(80).optional(),
});

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  // En login no se valida la política, solo que venga algo razonable.
  password: z.string().min(1).max(128),
});

export const UserRoleSchema = z.enum(['USER', 'ADMIN']);

export const UserPreferencesSchema = z
  .object({
    district: z.string().trim().max(80).optional(),
    currency: z.literal('PEN').optional(),
  })
  .strict();

export const UserProfileSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  role: UserRoleSchema,
  preferences: UserPreferencesSchema,
  createdAt: z.iso.datetime(),
});

/** Respuesta de register/login/refresh. El refresh token va en cookie httpOnly, nunca en el body. */
export const AuthResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: UserProfileSchema,
});

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type UserRole = z.infer<typeof UserRoleSchema>;
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;
export type UserProfile = z.infer<typeof UserProfileSchema>;
export type AuthResponse = z.infer<typeof AuthResponseSchema>;
