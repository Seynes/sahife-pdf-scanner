import { useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Lock,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CLASSIC_ILIMLER,
  createDraftQaCardForBlock,
  inspectOcrQualityRisk,
} from '../lib/medrese';
import { splitTextToKirikManaSlots } from '../lib/medrese';
import type { BookPage, KirikManaEntry, OcrBlock, SoruCevapKarti } from '../types';

type WorkshopTab = 'kirik' | 'terkip' | 'toplu' | 'qa';

interface MedreseWorkshopPanelProps {
  page: BookPage;
  onUpdateBlock: (blockId: string, patch: Partial<OcrBlock>) => void;
  onUpdatePage?: (pageId: string, patch: Partial<BookPage>) => void;
  onNotify?: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function MedreseWorkshopPanel({
  page,
  onUpdateBlock,
  onUpdatePage,
  onNotify,
}: MedreseWorkshopPanelProps) {
  const [activeTab, setActiveTab] = useState<WorkshopTab>('kirik');
  const [selectedBlockId, setSelectedBlockId] = useState<string>('');
  const [customIlimMode, setCustomIlimMode] = useState(false);

  const activeBlock =
    page.blocks.find((b) => b.id === selectedBlockId) ?? page.blocks[0] ?? null;

  const activeIlim = activeBlock?.ilimEtiketi ?? page.ilimEtiketi ?? '';
  const isPresetIlim =
    activeIlim === '' || CLASSIC_ILIMLER.some((item) => item.id === activeIlim);

  const qaCards = activeBlock?.soruCevapKartlari ?? [];
  const kirikEntries = activeBlock?.kirikMana ?? [];
  const qualityRisk = activeBlock
    ? inspectOcrQualityRisk(activeBlock.text)
    : { hasRisk: false, unreadableCount: 0, uncertainCount: 0 };

  const handleIlimChange = (value: string) => {
    if (value === '__custom__') {
      setCustomIlimMode(true);
      return;
    }
    setCustomIlimMode(false);
    const cleaned = value.trim() || undefined;
    if (activeBlock) {
      onUpdateBlock(activeBlock.id, { ilimEtiketi: cleaned });
    }
    if (onUpdatePage) {
      onUpdatePage(page.id, { ilimEtiketi: cleaned });
    }
  };

  const handleAddKirikEntry = () => {
    if (!activeBlock) return;
    const entry: KirikManaEntry = {
      id: `km_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      source: '',
      meaning: '',
    };
    onUpdateBlock(activeBlock.id, { kirikMana: [...kirikEntries, entry] });
  };

  const handleSplitKirikEntries = () => {
    if (!activeBlock || !activeBlock.text.trim()) return;
    const slots = splitTextToKirikManaSlots(activeBlock.text);
    onUpdateBlock(activeBlock.id, { kirikMana: slots });
    onNotify?.('info', `${slots.length} kelime kırık mâna taslağına aktarıldı.`);
  };

  const handleUpdateKirikEntry = (
    entryId: string,
    patch: Partial<KirikManaEntry>,
  ) => {
    if (!activeBlock) return;
    onUpdateBlock(activeBlock.id, {
      kirikMana: kirikEntries.map((item) =>
        item.id === entryId ? { ...item, ...patch } : item,
      ),
    });
  };

  const handleRemoveKirikEntry = (entryId: string) => {
    if (!activeBlock) return;
    onUpdateBlock(activeBlock.id, {
      kirikMana: kirikEntries.filter((item) => item.id !== entryId),
    });
  };

  const handleAddQaCard = () => {
    if (!activeBlock) return;
    const card: SoruCevapKarti = {
      id: `qa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      soru: '',
      cevap: '',
      ...(activeIlim ? { ilimEtiketi: activeIlim } : {}),
      needsTextReview: qualityRisk.hasRisk,
    };
    onUpdateBlock(activeBlock.id, { soruCevapKartlari: [...qaCards, card] });
  };

  const handleGenerateDraftQa = () => {
    if (!activeBlock) return;
    const result = createDraftQaCardForBlock(activeBlock, page.ilimEtiketi);
    if (!result.allowed) {
      onNotify?.('info', result.reason);
      return;
    }
    onUpdateBlock(activeBlock.id, {
      soruCevapKartlari: [...qaCards, result.card],
    });
    onNotify?.('success', 'Taslak soru-cevap kartı eklendi.');
  };

  const handleUpdateQaCard = (
    cardId: string,
    patch: Partial<SoruCevapKarti>,
  ) => {
    if (!activeBlock) return;
    onUpdateBlock(activeBlock.id, {
      soruCevapKartlari: qaCards.map((c) =>
        c.id === cardId ? { ...c, ...patch } : c,
      ),
    });
  };

  const handleRemoveQaCard = (cardId: string) => {
    if (!activeBlock) return;
    onUpdateBlock(activeBlock.id, {
      soruCevapKartlari: qaCards.filter((c) => c.id !== cardId),
    });
  };

  const tabs: Array<{ id: WorkshopTab; label: string }> = [
    { id: 'kirik', label: 'Kırık Mana' },
    { id: 'terkip', label: 'Terkip' },
    { id: 'toplu', label: 'Toplu Mana' },
    { id: 'qa', label: 'Soru-Cevap' },
  ];

  return (
    <div className="p-3 rounded-xl border border-slate-200 bg-[#F5F7F9] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F2540]">
          <BookMarked className="w-3.5 h-3.5 text-teal-700" />
          <span>Medrese Atölyesi</span>
        </div>

        {/* 12 İlim Etiketi (genişletilebilir) */}
        <div className="flex items-center gap-1.5">
          {customIlimMode || !isPresetIlim ? (
            <input
              type="text"
              value={activeIlim}
              onChange={(e) => {
                const next = e.target.value;
                if (activeBlock) {
                  onUpdateBlock(activeBlock.id, { ilimEtiketi: next || undefined });
                }
                if (onUpdatePage) {
                  onUpdatePage(page.id, { ilimEtiketi: next || undefined });
                }
              }}
              placeholder="Özel ilim…"
              aria-label="Özel ilim etiketi"
              className="w-32 min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-800"
            />
          ) : (
            <select
              value={activeIlim}
              onChange={(e) => handleIlimChange(e.target.value)}
              aria-label="İlim etiketi"
              className="min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-800"
            >
              <option value="">İlim seç (12)</option>
              {CLASSIC_ILIMLER.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
              <option value="__custom__">+ Özel ilim…</option>
            </select>
          )}
        </div>
      </div>

      {page.blocks.length === 0 ? (
        <p className="text-[11px] text-slate-500">
          Çalışma notu eklemek için önce sayfada OCR çalıştırın veya blok ekleyin.
        </p>
      ) : (
        <>
          {page.blocks.length > 1 && (
            <select
              value={activeBlock?.id ?? ''}
              onChange={(e) => setSelectedBlockId(e.target.value)}
              aria-label="Çalışılacak blok"
              className="w-full min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700"
            >
              {page.blocks.map((b, idx) => (
                <option key={b.id} value={b.id}>
                  Blok {idx + 1}: {b.text.replace(/\s+/g, ' ').slice(0, 42) || '(boş)'}
                </option>
              ))}
            </select>
          )}

          {/* 4 Workshop Tabs */}
          <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-200/70 rounded-lg">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[30px] px-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white text-[#0F2540] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeBlock && activeTab === 'kirik' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-600">
                  Kelime/öbek karşılıkları ({kirikEntries.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSplitKirikEntries}
                    className="min-h-[28px] px-2 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Kelimelere Böl
                  </button>
                  <button
                    type="button"
                    onClick={handleAddKirikEntry}
                    className="min-h-[28px] px-2 rounded-md bg-teal-700 text-white text-[11px] font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Ekle</span>
                  </button>
                </div>
              </div>

              {kirikEntries.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {kirikEntries.map((entry) => (
                    <div key={entry.id} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        dir={activeBlock.dir}
                        value={entry.source}
                        onChange={(e) =>
                          handleUpdateKirikEntry(entry.id, { source: e.target.value })
                        }
                        placeholder="Kelime"
                        className="w-2/5 min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                      />
                      <input
                        type="text"
                        value={entry.meaning}
                        onChange={(e) =>
                          handleUpdateKirikEntry(entry.id, { meaning: e.target.value })
                        }
                        placeholder="Karşılık"
                        className="flex-1 min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveKirikEntry(entry.id)}
                        aria-label="Satırı sil"
                        className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeBlock && activeTab === 'terkip' && (
            <textarea
              rows={3}
              value={activeBlock.terkipNotu ?? ''}
              onChange={(e) =>
                onUpdateBlock(activeBlock.id, { terkipNotu: e.target.value })
              }
              placeholder="Mübtedâ-haber, muzâf-muzâfun ileyh, irâb ve sarf notları…"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          )}

          {activeBlock && activeTab === 'toplu' && (
            <textarea
              rows={3}
              value={activeBlock.topluMana ?? ''}
              onChange={(e) =>
                onUpdateBlock(activeBlock.id, { topluMana: e.target.value })
              }
              placeholder="İbarenin bütünlüklü toplu mânası…"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          )}

          {activeBlock && activeTab === 'qa' && (
            <div className="space-y-2">
              {qualityRisk.hasRisk && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Bu blokta{' '}
                    {[
                      qualityRisk.unreadableCount > 0
                        ? `${qualityRisk.unreadableCount} [okunamadı]`
                        : '',
                      qualityRisk.uncertainCount > 0
                        ? `${qualityRisk.uncertainCount} [?kelime]`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ve ')}{' '}
                    var. Otomatik soru-cevap üretimi kilitlendi; önce asıl metni kontrol edin.
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={qualityRisk.hasRisk}
                  onClick={handleGenerateDraftQa}
                  className="min-h-[30px] px-2.5 rounded-lg bg-[#0F2540] hover:bg-[#163459] disabled:opacity-45 text-white text-[11px] font-semibold flex items-center gap-1.5"
                >
                  {qualityRisk.hasRisk ? (
                    <Lock className="w-3 h-3 text-amber-300" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-teal-300" />
                  )}
                  <span>Taslak Üret</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddQaCard}
                  className="min-h-[30px] px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>Kart Ekle</span>
                </button>
              </div>

              {qaCards.length > 0 && (
                <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
                  {qaCards.map((card) => (
                    <div
                      key={card.id}
                      className={`p-2 rounded-lg border bg-white space-y-1.5 ${
                        card.needsTextReview ? 'border-amber-300' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={card.soru}
                          onChange={(e) =>
                            handleUpdateQaCard(card.id, { soru: e.target.value })
                          }
                          placeholder="Soru"
                          className="flex-1 min-h-[28px] px-2 rounded border border-slate-200 text-xs font-medium text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveQaCard(card.id)}
                          aria-label="Kartı sil"
                          className="min-w-[26px] min-h-[26px] flex items-center justify-center rounded text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={card.cevap}
                        onChange={(e) =>
                          handleUpdateQaCard(card.id, { cevap: e.target.value })
                        }
                        placeholder="Cevap"
                        className="w-full rounded border border-slate-200 px-2 py-1.5 text-xs text-slate-700"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
