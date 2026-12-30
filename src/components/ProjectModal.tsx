import { useRef, useState } from 'react';
import { FolderPlus, Paperclip, Trash2, X } from 'lucide-react';
import type { ProjectFolder } from '../types/tdbg.ts';
import { processUploadedFile } from '../lib/files.ts';

const PROJECT_COLORS = ['#2563EB', '#10A37F', '#7C3AED', '#EA580C', '#DB2777', '#475569'];

interface ProjectModalProps {
  project: ProjectFolder | null;
  onSave: (proj: ProjectFolder) => void;
  onDelete?: (projectId: string) => void;
  onClose: () => void;
}

export function ProjectModal({ project, onSave, onDelete, onClose }: ProjectModalProps) {
  const [name, setName] = useState(project?.name || '');
  const [color, setColor] = useState(project?.color || PROJECT_COLORS[0]);
  const [instructions, setInstructions] = useState(project?.instructions || '');
  const [referenceNotes, setReferenceNotes] = useState(project?.referenceNotes || '');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleImportDocs = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      const fileArray = Array.from(files).slice(0, 6);
      const chunks: string[] = [];
      for (const f of fileArray) {
        try {
          const att = await processUploadedFile(f);
          if (att.extractedText?.trim()) {
            chunks.push(`--- ${att.name} ---\n${att.extractedText.trim().slice(0, 8_000)}`);
          } else {
            chunks.push(`--- ${att.name} (document ajouté comme référence) ---`);
          }
        } catch {
          chunks.push(`--- ${f.name} (format non extrait automatiquement) ---`);
        }
      }
      if (chunks.length > 0) {
        setReferenceNotes((prev) => `${prev ? `${prev}\n\n` : ''}${chunks.join('\n\n')}`.slice(0, 40_000));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de lire ce fichier.');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Donnez un nom à ce dossier.');
      return;
    }
    const now = Date.now();
    onSave({
      id: project?.id || `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName.slice(0, 60),
      color,
      instructions: instructions.trim().slice(0, 4_000),
      referenceNotes: referenceNotes.trim().slice(0, 40_000),
      createdAt: project?.createdAt || now,
      updatedAt: now,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-black/10 bg-white text-[#0D0D0D] shadow-2xl dark:border-white/12 dark:bg-[#242424] dark:text-[#ECECEC]"
      >
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2">
            <FolderPlus className="h-5 w-5 text-[var(--tdbg-accent)]" />
            <h2 className="text-[16px] font-semibold">
              {project ? 'Modifier le dossier' : 'Nouveau projet / dossier'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 text-sm">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
              Nom du projet
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ex: Révisions BAC Maths, Mémoire, Mon Business..."
              maxLength={60}
              className="w-full rounded-xl border border-black/12 bg-transparent px-3.5 py-2.5 text-sm focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
              Couleur du dossier
            </label>
            <div className="flex items-center gap-2">
              {PROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Couleur ${c}`}
                  className={`h-7 w-7 rounded-full transition-transform ${
                    color === c ? 'scale-110 ring-2 ring-offset-2 ring-[var(--tdbg-accent)] dark:ring-offset-[#242424]' : 'hover:scale-105'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
              Instructions propres au dossier (optionnel)
            </label>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={3}
              placeholder="ex: Explique étape par étape comme un prof de Terminale D au Burkina Faso..."
              className="w-full resize-none rounded-xl border border-black/12 bg-transparent px-3.5 py-2 text-sm focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
                Notes & documents de référence (injectés automatiquement)
              </label>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-1 rounded-full border border-black/12 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10"
              >
                <Paperclip className="h-3 w-3" />
                {importing ? 'Lecture…' : 'Importer fichier'}
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleImportDocs(e.target.files)}
              />
            </div>
            <textarea
              value={referenceNotes}
              onChange={(e) => setReferenceNotes(e.target.value)}
              rows={4}
              placeholder="Collez ici des extraits de cours, définitions, plan de mémoire ou consignes clients..."
              className="w-full resize-none rounded-xl border border-black/12 bg-transparent px-3.5 py-2 text-xs leading-relaxed focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15"
            />
          </div>

          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-black/8 px-5 py-3.5 dark:border-white/10">
          {project && onDelete ? (
            <button
              type="button"
              onClick={() => {
                onDelete(project.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Supprimer
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[var(--tdbg-accent)] px-4 py-2 text-xs font-medium text-[var(--tdbg-accent-fg)] hover:opacity-90"
            >
              {project ? 'Enregistrer' : 'Créer le projet'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
