import { createBrowserRouter, type RouteObject } from 'react-router';
import { LoginPage } from '@/features/auth/login-page';
import { CatalogPage } from '@/features/catalog/catalog-page';
import { ChatPage } from '@/features/chat/chat-page';
import { ComparePage } from '@/features/compare/compare-page';
import { FavoritesPage } from '@/features/favorites/favorites-page';
import { NotificationsPage } from '@/features/notifications/notifications-page';
import { OfferPage } from '@/features/offer/offer-page';
import { HomePage } from '@/features/home/home-page';
import { NotFoundPage } from '@/features/home/not-found-page';
import { AppLayout } from './app-layout';

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'chat/:id?', element: <ChatPage /> },
      { path: 'catalogo', element: <CatalogPage /> },
      { path: 'comparar', element: <ComparePage /> },
      { path: 'favoritos', element: <FavoritesPage /> },
      { path: 'ofertas/:id', element: <OfferPage /> },
      { path: 'avisos', element: <NotificationsPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
