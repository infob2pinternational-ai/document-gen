// Pure helpers shared by api/whatsapp.js and api/bizylead-webhook.js.
import crypto from 'crypto';

/**
 * The text of a message that carries a link to a file. Bizylead's API only
 * takes a text body, so a document is sent as caption + link. Both parts must
 * survive: the caption must not replace the link.
 */
export function buildTextWithMedia(text, mediaUrl) {
  return [text, mediaUrl].filter(part => typeof part === 'string' && part.trim()).join('\n');
}

// A message only ever moves forward: queued -> sent -> delivered -> read.
const STATUS_RANK = { queued: 0, sent: 1, delivered: 2, read: 3 };

/** The status values whatsapp_messages accepts from a provider event, or null for anything else. */
export function normaliseProviderStatus(raw) {
  const status = String(raw ?? '').trim().toLowerCase();
  if (status === 'played') return 'read';   // a voice note was played: as good as read
  return status === 'failed' || status in STATUS_RANK ? status : null;
}

/**
 * PostgREST path that applies a provider status update only if it moves the
 * message forward. Webhooks can arrive out of order (a late "delivered" after
 * "read"), and a blind update would show the older status again. The id comes
 * from an external request, so it is URL-encoded rather than interpolated.
 */
export function statusUpdatePath(waMessageId, nextStatus) {
  const from = nextStatus === 'failed'
    ? ['queued', 'sent']
    : Object.keys(STATUS_RANK).filter(status => STATUS_RANK[status] < STATUS_RANK[nextStatus]);
  return `whatsapp_messages?wa_message_id=eq.${encodeURIComponent(String(waMessageId))}&status=in.(${from.join(',')})`;
}

// WhatsApp error codes worth explaining in plain words to the person who sent the message.
const FRIENDLY_ERRORS = {
  131047: 'Not delivered: more than 24 hours since this customer last messaged. WhatsApp only allows an approved template message now.',
  131026: 'Not delivered: this number cannot receive WhatsApp messages (not on WhatsApp, or blocked the business).'
};

/** A provider error as short plain text; providers send a string or an object. */
export function providerErrorText(error) {
  if (error == null || error === '') return null;
  if (typeof error === 'object' && FRIENDLY_ERRORS[Number(error.code)]) return FRIENDLY_ERRORS[Number(error.code)];
  const text = typeof error === 'string' ? error : (error.details || error.message || error.title || JSON.stringify(error));
  return String(text).slice(0, 500);
}

const MEDIA_HINT = '(open Bizylead to view)';

/**
 * Turns one Bizylead "message" event (payload.data) into what the inbox stores: the text to show,
 * the whatsapp_messages.message_type, and attachment details. Covers every kind seen from Bizylead -
 * before this, any message without plain text (voice notes, photos, videos, files, button replies...)
 * was silently dropped. Bizylead sends media as an id only, with no link, so media are labelled.
 * Returns null when the event carries nothing to show.
 */
/** Meta media id and type for a media event, so staff can open the file from the CRM later. */
function mediaOf(content, kind) {
  const id = String(content.mediaId || content.id || '').trim();
  if (!/^\d{5,40}$/.test(id)) return undefined;
  const mimeType = typeof content.mimeType === 'string' ? content.mimeType.slice(0, 100) : null;
  return { id, mimeType, kind };
}

export function describeInboundMessage(data) {
  const described = describeInboundMessageText(data);
  if (!described) return null;
  const type = String(data.messageType || data.type || '').toLowerCase();
  if (['image', 'video', 'audio', 'document', 'sticker'].includes(type)) {
    const content = (data.content && typeof data.content === 'object') ? data.content : {};
    const media = mediaOf(content, type);
    if (media) described.media = media;
  }
  return described;
}

function describeInboundMessageText(data) {
  if (!data || typeof data !== 'object') return null;
  const type = String(data.messageType || data.type || '').toLowerCase();
  const content = (data.content && typeof data.content === 'object') ? data.content : {};
  const caption = typeof content.caption === 'string' && content.caption.trim() ? content.caption.trim() : '';
  const withCaption = label => caption ? `${label}: ${caption}` : `${label} ${MEDIA_HINT}`;
  const plainText = typeof content.text === 'string' ? content.text
    : typeof content.body === 'string' ? content.body
    : typeof data.content === 'string' ? data.content : '';

  switch (type) {
    case '':
    case 'text':
      return plainText.trim() ? { text: plainText, messageType: 'text' } : null;
    case 'image':
      return { text: withCaption('📷 Photo'), messageType: 'image', attachmentType: 'image' };
    case 'video':
      return { text: withCaption('🎥 Video'), messageType: 'document', attachmentType: 'document' };
    case 'audio': {
      const voice = /opus|ogg/i.test(String(content.mimeType || ''));
      return { text: `${voice ? '🎤 Voice note' : '🎵 Audio'} ${MEDIA_HINT}`, messageType: 'document', attachmentType: 'document' };
    }
    case 'document': {
      const name = typeof content.filename === 'string' && content.filename.trim() ? content.filename.trim() : 'File';
      const pdf = /pdf/i.test(String(content.mimeType || '')) || /\.pdf$/i.test(name);
      return { text: caption ? `📄 ${name}: ${caption}` : `📄 ${name} ${MEDIA_HINT}`, messageType: 'document', attachmentType: pdf ? 'pdf' : 'document', attachmentName: name };
    }
    case 'sticker':
      return { text: '🙂 Sticker', messageType: 'image', attachmentType: 'image' };
    case 'interactive': {
      const title = content.buttonReply?.title || content.listReply?.title || content.button_reply?.title || content.list_reply?.title;
      return { text: title ? `🔘 ${title}` : '🔘 Button reply', messageType: 'interactive' };
    }
    case 'button':
      return { text: `🔘 ${content.text || content.payload || 'Button reply'}`, messageType: 'interactive' };
    case 'location': {
      const lat = Number(content.latitude), lng = Number(content.longitude);
      const place = [content.name, content.address].filter(Boolean).join(', ');
      const link = Number.isFinite(lat) && Number.isFinite(lng) ? ` https://maps.google.com/?q=${lat},${lng}` : '';
      return { text: `📍 Location${place ? `: ${place}` : ''}${link}`, messageType: 'location' };
    }
    case 'contacts': {
      const first = Array.isArray(content.contacts) ? content.contacts[0] : null;
      const name = first?.name?.formatted_name || first?.name?.first_name || '';
      const phone = first?.phones?.[0]?.phone || first?.phones?.[0]?.wa_id || '';
      return { text: `👤 Shared a contact${name ? `: ${name}` : ''}${phone ? ` (${phone})` : ''}`, messageType: 'text' };
    }
    case 'reaction':
      return content.emoji ? { text: `Reacted ${content.emoji}`, messageType: 'text' } : null;
    case 'edit': {
      const body = content.rawMessagePart?.message?.text?.body;
      return { text: body ? `✏️ Edited message: ${body}` : '✏️ The customer edited a message', messageType: 'text' };
    }
    case 'revoke':
      return { text: '🚫 The customer deleted a message', messageType: 'text' };
    default:
      return { text: '⚠️ A message the CRM cannot show - open Bizylead or WhatsApp to see it', messageType: 'text' };
  }
}

/** True when no secret is configured, or the request presents the configured one. */
export function sharedSecretMatches(configured, presented) {
  if (!configured) return true;
  if (typeof presented !== 'string' || !presented) return false;
  const digest = value => crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(digest(presented), digest(configured));
}
