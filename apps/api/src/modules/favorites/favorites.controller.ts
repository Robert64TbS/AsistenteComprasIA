import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { FavoriteItem } from '@asistente-compras/shared';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { FavoritesService } from './favorites.service';

@UseGuards(AuthGuard)
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<FavoriteItem[]> {
    return this.favorites.list(user.id);
  }

  @Put(':offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  add(
    @CurrentUser() user: AuthUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ): Promise<void> {
    return this.favorites.add(user.id, offerId);
  }

  @Delete(':offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ): Promise<void> {
    return this.favorites.remove(user.id, offerId);
  }
}
