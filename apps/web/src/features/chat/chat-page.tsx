import type { ConversationMessage, OfferSummary } from '@asistente-compras/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useRef, useState, type SyntheticEvent } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { ComparisonTable } from '@/components/comparison-table';
import { OfferCard } from '@/components/offer-card';
import { Button } from '@/components/ui/button';
import { useFavorites } from '@/features/favorites/use-favorites';
import { errorMessage } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { useCompare } from '@/stores/compare';
import { useSession } from '@/stores/session';
import {
  createConversation,
  getConversation,
  listConversations,
  patchCriteria,
  streamMessage,
} from './chat-api';
import { IDLE, liveReducer } from './chat-state';
import { CriteriaChips } from './criteria-chips';

const STAGE_TEXT = { thinking: 'Pensando…', searching: 'Buscando en las tiendas…' } as const;

export function ChatPage() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  if (!loggedIn) {
    return (
      <section className="flex flex-col items-start gap-3">
        <h1 className="text-xl font-semibold">Asistente</h1>
        <p className="text-muted-foreground">
          Para usar el asistente necesitas una cuenta (así controlamos el uso de la IA). El catálogo
          y el comparador funcionan sin cuenta.
        </p>
        <Button asChild>
          <Link to="/login?next=/chat">Iniciar sesión</Link>
        </Button>
      </section>
    );
  }
  return <Chat />;
}

function Chat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [live, dispatch] = useReducer(liveReducer, IDLE);
  const [draft, setDraft] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const replaceCompare = useCompare((state) => state.replace);
  const { favoriteFor } = useFavorites();

  const conversations = useQuery({ queryKey: ['conversations'], queryFn: listConversations });
  const detail = useQuery({
    queryKey: ['conversation', id],
    queryFn: () => getConversation(id ?? ''),
    enabled: id !== undefined,
  });
  const criteria = useMutation({
    mutationFn: (patch: Parameters<typeof patchCriteria>[1]) => patchCriteria(id ?? '', patch),
    onSuccess: () => client.invalidateQueries({ queryKey: ['conversation', id] }),
  });

  // Al cambiar de conversación se corta el turno en curso y se limpia lo que estaba en vivo.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [id],
  );

  const send = async (content: string) => {
    const text = content.trim();
    if (!text || live.streaming) return;
    dispatch({ type: 'send', content: text });
    setDraft('');
    try {
      let conversationId = id;
      if (!conversationId) {
        conversationId = (await createConversation()).id;
        await navigate(`/chat/${conversationId}`, { replace: true });
      }
      const controller = new AbortController();
      abortRef.current = controller;
      await streamMessage(
        conversationId,
        text,
        (event) => {
          dispatch({ type: 'event', event });
        },
        controller.signal,
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ['conversation', conversationId] }),
        client.invalidateQueries({ queryKey: ['conversations'] }),
      ]);
      dispatch({ type: 'event', event: { type: 'done' } });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      dispatch({ type: 'failed', message: errorMessage(error) });
    }
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(draft);
  };

  const offersById = new Map<string, OfferSummary>();
  for (const offer of [
    ...(detail.data?.offers ?? []),
    ...live.results,
    ...(live.comparison?.offers ?? []),
  ]) {
    offersById.set(offer.id, offer);
  }
  const messages = id ? (detail.data?.messages ?? []) : [];
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <aside className="md:w-56 md:shrink-0">
        <details className="md:open:block" open>
          <summary className="cursor-pointer text-sm font-medium md:hidden">Conversaciones</summary>
          <div className="mt-2 flex flex-col gap-1">
            <Button asChild variant="outline" size="sm">
              <Link to="/chat">Nueva conversación</Link>
            </Button>
            <nav aria-label="Conversaciones">
              <ul className="flex flex-col gap-1">
                {(conversations.data ?? []).map((conversation) => (
                  <li key={conversation.id}>
                    <NavLink
                      to={`/chat/${conversation.id}`}
                      className={({ isActive }) =>
                        cn(
                          'block truncate rounded-md px-2 py-1 text-sm hover:bg-accent',
                          isActive && 'bg-accent font-medium',
                        )
                      }
                    >
                      {conversation.title ?? 'Sin título'}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </details>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-4">
        <h1 className="sr-only">Asistente</h1>
        {!id && messages.length === 0 && !live.pendingUser && (
          <div className="rounded-lg border p-4 text-sm text-muted-foreground">
            Cuéntame qué buscas, por ejemplo: “un armario de hasta S/ 800 para un espacio de 1.20
            m”. Te haré pocas preguntas y buscaré en las tiendas.
          </div>
        )}
        {detail.isError && (
          <p role="alert" className="text-destructive">
            {errorMessage(detail.error)}
          </p>
        )}

        <ol className="flex flex-col gap-4" aria-live="polite">
          {messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              offersById={offersById}
              favoriteFor={favoriteFor}
              interactive={message.id === lastAssistant?.id && !live.streaming}
              onAnswer={(answer) => {
                void send(answer);
              }}
            />
          ))}
          {live.pendingUser && (
            <li className="self-end rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
              {live.pendingUser}
            </li>
          )}
          {live.stage && (
            <li className="text-sm text-muted-foreground" role="status">
              {STAGE_TEXT[live.stage]}
            </li>
          )}
        </ol>

        {live.comparison && (
          <div className="flex flex-col gap-2">
            <h2 className="font-medium">Comparación</h2>
            <ComparisonTable comparison={live.comparison} />
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                if (live.comparison) {
                  replaceCompare(live.comparison.offers.map((offer) => offer.id));
                  void navigate('/comparar');
                }
              }}
            >
              Abrir en el comparador
            </Button>
          </div>
        )}

        {live.results.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm">
              Ver todos los resultados ({live.results.length})
            </summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {live.results.map((offer) => (
                <OfferCard key={offer.id} offer={offer} favorite={favoriteFor(offer)} />
              ))}
            </div>
          </details>
        )}

        {live.error && (
          <p role="alert" className="text-sm text-destructive">
            {live.error}
          </p>
        )}

        <div className="sticky bottom-0 flex flex-col gap-2 border-t bg-background pt-3">
          {detail.data && (
            <CriteriaChips
              criteria={detail.data.criteria}
              disabled={live.streaming || criteria.isPending}
              onChange={(patch) => {
                criteria.mutate(patch);
              }}
            />
          )}
          <form onSubmit={onSubmit} className="flex gap-2">
            <label htmlFor="mensaje" className="sr-only">
              Mensaje
            </label>
            <textarea
              id="mensaje"
              rows={2}
              maxLength={2000}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
              placeholder="Escribe tu mensaje…"
              className="flex-1 resize-none rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <Button type="submit" disabled={live.streaming || !draft.trim()}>
              Enviar
            </Button>
          </form>
        </div>
      </section>
    </div>
  );
}

function MessageItem({
  message,
  offersById,
  favoriteFor,
  interactive,
  onAnswer,
}: {
  message: ConversationMessage;
  offersById: Map<string, OfferSummary>;
  favoriteFor: ReturnType<typeof useFavorites>['favoriteFor'];
  interactive: boolean;
  onAnswer: (answer: string) => void;
}) {
  if (message.role === 'user') {
    return (
      <li className="max-w-[85%] self-end rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
        {message.content}
      </li>
    );
  }
  const turn = message.turn;
  const notes = new Map(turn?.comparisonNotes.map((note) => [note.offerId, note.note]));
  const highlighted = (turn?.highlightedOfferIds ?? []).flatMap((offerId) => {
    const offer = offersById.get(offerId);
    return offer ? [offer] : [];
  });
  return (
    <li className="flex flex-col gap-3">
      <p className="max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm">{message.content}</p>
      {highlighted.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {highlighted.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              highlighted
              favorite={favoriteFor(offer)}
              note={notes.get(offer.id)}
            />
          ))}
        </div>
      )}
      {interactive && turn && turn.questions.length > 0 && (
        <div className="flex flex-col gap-2">
          {turn.questions.map((question) => (
            <div key={question.key} className="flex flex-col gap-1">
              <p className="text-sm">{question.text}</p>
              {question.options && (
                <div className="flex flex-wrap gap-2">
                  {question.options.map((option) => (
                    <Button
                      key={option}
                      size="sm"
                      variant="outline"
                      className="rounded-full"
                      onClick={() => {
                        onAnswer(option);
                      }}
                    >
                      {option}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
