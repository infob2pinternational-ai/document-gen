import React, { useEffect, useState } from 'react';
import { AlertCircle, FileText, Film, Image as ImageIcon, Play, RotateCw } from 'lucide-react';
import { whatsappService } from '../services/whatsappService';

const ACTIONS: Record<string, { label: string; Icon: typeof Play }> = {
  audio: { label: 'Play voice note', Icon: Play },
  image: { label: 'View photo', Icon: ImageIcon },
  sticker: { label: 'View sticker', Icon: ImageIcon },
  video: { label: 'Play video', Icon: Film },
  document: { label: 'Open file', Icon: FileText },
};

/** Loads a customer's file only when staff ask for it, through the signed-in server endpoint. */
export const WhatsAppMedia: React.FC<{ messageId: string; kind?: string }> = ({ messageId, kind }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [type, setType] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const blob = await whatsappService.fetchMedia(messageId);
      setType(blob.type);
      setUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this file.');
    } finally {
      setLoading(false);
    }
  };

  if (url) {
    if (type.startsWith('audio/')) return <audio className="wa-media-audio" controls autoPlay src={url} aria-label="Voice note" />;
    if (type.startsWith('image/')) {
      return (
        <a href={url} target="_blank" rel="noopener noreferrer" title="Open full size">
          <img className="wa-media-img" src={url} alt="Photo from the customer" />
        </a>
      );
    }
    if (type.startsWith('video/')) return <video className="wa-media-video" controls src={url} aria-label="Video" />;
    return <a className="wa-btn wa-btn-sm wa-media-btn" href={url} target="_blank" rel="noopener noreferrer"><FileText size={14} /> Open file</a>;
  }

  const { label, Icon } = ACTIONS[kind || ''] || ACTIONS.document;
  return (
    <div className="wa-media">
      <button type="button" className="wa-btn wa-btn-sm wa-media-btn" onClick={load} disabled={loading}>
        {loading ? <RotateCw size={14} className="animate-spin" /> : <Icon size={14} />}
        <span>{loading ? 'Loading…' : error ? 'Try again' : label}</span>
      </button>
      {error && <span role="status" className="wa-media-error"><AlertCircle size={12} /> {error}</span>}
    </div>
  );
};
