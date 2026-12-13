/** `toolName` de los mensajes internos (role TOOL) que no son llamadas del modelo. */
export const CRITERIA_EDIT_TOOL_NAME = 'criteria_edit';

/** Tools cuyo resultado trae ofertas (`structured.offers`). */
export const OFFER_TOOL_NAMES = ['search_products', 'get_offer_details'] as const;

/** Ofertas citadas que se devuelven al recargar una conversación. */
export const MAX_CONVERSATION_OFFERS = 60;
