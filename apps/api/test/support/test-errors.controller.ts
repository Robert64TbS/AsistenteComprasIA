import { Body, Controller, Get, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsInt, Min } from 'class-validator';

export class CreateThingDto {
  @IsEmail()
  email!: string;

  @IsInt()
  @Min(1)
  quantity!: number;
}

/** Rutas que solo existen en los tests e2e para forzar errores. */
@Controller('__test__')
export class TestErrorsController {
  @Get('boom')
  boom(): never {
    throw new Error('SELECT * FROM "User" falló: conexión rechazada en 10.0.0.5');
  }

  @Post('things')
  create(@Body() dto: CreateThingDto): CreateThingDto {
    return dto;
  }

  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  @Get('limited')
  limited(): { ok: true } {
    return { ok: true };
  }
}
