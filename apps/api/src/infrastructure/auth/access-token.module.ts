import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../config/env.schema';
import { AccessTokenService } from './access-token.service';
import { AdminGuard, AuthGuard, OptionalAuthGuard } from './auth.guards';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
        signOptions: { algorithm: 'HS256' },
      }),
    }),
  ],
  providers: [AccessTokenService, AuthGuard, OptionalAuthGuard, AdminGuard],
  exports: [AccessTokenService, AuthGuard, OptionalAuthGuard, AdminGuard],
})
export class AccessTokenModule {}
