// Aba "Modelos": num projeto feito de modelo, a lista do que falta preencher (fotos e textos); nos outros, a galeria.
import React, { useRef, useState } from 'react';
import { Images, Music, Plus, RefreshCw, Volume2, VolumeX, Loader2 } from 'lucide-react';
import { useStore } from '../store.js';
import { vagasDe, camposDe } from '../shared/vaga.js';
import { modeloDef } from '../shared/modelos.js';
import { refazModelo } from '../engine/modelos.js';
import { mediaUrl } from '../engine/util.js';
import { dnd } from '../dnd.js';
import { Seg } from '../components/ui.jsx';
import { escolheArquivo } from '../components/Vagas.jsx';
import GaleriaModelos, { FORMATOS, abreModelo } from '../components/GaleriaModelos.jsx';

function Vaga({ c }) {
  const m = useStore((s) => s.project.media.find((x) => x.id === c.mediaId));
  const meta = useStore((s) => s.meta[c.mediaId]);
  const [alvo, setAlvo] = useState(false);
  const s = useStore.getState;
  const aceita = (e) => [...(e.dataTransfer?.types || [])].includes('Files') || dnd.item?.kind === 'media';
  const solta = (e) => {
    setAlvo(false);
    if (!aceita(e)) return;
    e.preventDefault();
    e.nativeEvent.__timelineHandled = true;
    const it = dnd.item;
    const itens = it?.kind === 'media' ? (it.ids || [it.id]).map((mediaId) => ({ mediaId })) : [...e.dataTransfer.files].map((f) => ({ path: window.api.pathForFile(f) })).filter((x) => x.path);
    if (itens.length) s().preencheVagas(c.id, itens);
  };
  const cheia = c.vaga.cheia, th = meta?.thumbs;
  return (
    <div className={`vaga-item ${alvo ? 'alvo' : ''}`} onClick={() => { s().mostraClipe(c.id); s().select({ type: 'clip', id: c.id }); }}
      onDragOver={(e) => { if (aceita(e)) { e.preventDefault(); setAlvo(true); } }} onDragLeave={() => setAlvo(false)} onDrop={solta}>
      <div className={`mini ${cheia ? '' : 'vazia'}`}>
        {!cheia ? <Plus size={18} /> : m?.type === 'image' && th?.mini ? <img src={mediaUrl(th.mini)} alt="" draggable={false} />
          : th?.sprite ? <div style={{ position: 'absolute', inset: 0, backgroundImage: `url("${mediaUrl(th.sprite)}")`, backgroundSize: `${th.count * 100}% 100%` }} /> : <Loader2 size={16} className="spin" />}
      </div>
      <div className="txt"><div>{c.vaga.nome}</div><div className="hint">{cheia ? m?.name : 'Arraste para cá ou escolha'}</div></div>
      {cheia && m?.type === 'video' && m.hasAudio && (
        <button className="icon-btn sm" title={c.muted ? 'Ligar o som deste vídeo' : 'Tirar o som deste vídeo'} onClick={(e) => { e.stopPropagation(); s().updateClip(c.id, { muted: !c.muted }); }}>{c.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>
      )}
      <button className="btn small" onClick={(e) => { e.stopPropagation(); escolheArquivo(c.id); }}>{cheia ? 'Trocar' : 'Escolher'}</button>
    </div>
  );
}

function Campo({ f }) {
  const marcado = useRef(false);
  const s = useStore.getState;
  return (
    <div className="campo-modelo">
      <label htmlFor={`campo-${f.nome}`}>{f.nome}</label>
      <textarea id={`campo-${f.nome}`} rows={f.txt.length > 34 ? 2 : 1} value={f.txt} onKeyDown={(e) => e.stopPropagation()}
        onFocus={() => { marcado.current = false; s().mostraClipe(f.ids[0]); }}
        onChange={(e) => {
          // um passo de "desfazer" por edição, não por letra
          if (!marcado.current) { s().checkpoint(); marcado.current = true; }
          s().mudaCampo(f.nome, e.target.value);
        }} />
    </div>
  );
}

function Preencher() {
  const project = useStore((s) => s.project);
  const [refazendo, setRefazendo] = useState(false);
  const vagas = vagasDe(project), campos = camposDe(project), falta = vagas.filter((c) => !c.vaga.cheia);
  const def = modeloDef(project.modelo.id);
  const refaz = async (ratio, cor) => {
    setRefazendo(true);
    try {
      const nome = `${project.name.replace(/ \((Vertical|Quadrado|Horizontal)[^)]*\)$/, '')} (${FORMATOS.find((f) => f.value === ratio).label}${cor !== def.cores[0].id ? `, ${def.cores.find((c) => c.id === cor)?.nome}` : ''})`;
      await abreModelo(async () => ({ ...(await refazModelo(project, ratio, cor)), name: nome }));
      useStore.getState().toastMsg(`Criado "${nome}" com as mesmas fotos e textos. O projeto anterior continua salvo.`, 'info', 6000);
    } catch (e) { useStore.getState().toastMsg(`Não foi possível criar: ${e.message}`, 'err', 6000); }
    setRefazendo(false);
  };
  return (
    <>
      {vagas.length > 0 && <>
        <div className="lp-section-title">Fotos e vídeos · {vagas.length - falta.length} de {vagas.length}</div>
        <button className="btn primary" style={{ width: '100%', marginBottom: 10 }} disabled={!falta.length} onClick={() => escolheArquivo(falta[0].id)}>
          <Images size={15} /> {falta.length ? 'Escolher várias de uma vez' : 'Tudo preenchido'}
        </button>
        {vagas.map((c) => <Vaga key={c.id} c={c} />)}
      </>}
      {campos.length > 0 && <>
        <div className="lp-section-title">Textos</div>
        {campos.map((f) => <Campo key={f.nome} f={f} />)}
        <div className="hint">A letra diminui sozinha quando o texto é maior que o espaço. Para mudar fonte, cor ou animação, clique no texto no reprodutor.</div>
      </>}
      <div className="lp-section-title">Música</div>
      <button className="btn" style={{ width: '100%' }} onClick={() => useStore.setState({ leftTab: 'audio' })}><Music size={15} /> Colocar uma música</button>
      <div className="lp-section-title">Fazer outra versão</div>
      <div className="hint" style={{ marginBottom: 8 }}>Cria outro projeto com as mesmas fotos, textos e música. Ajustes feitos à mão na linha do tempo não vão junto.</div>
      <div className="lp-row" style={{ flexWrap: 'wrap' }}>
        {FORMATOS.filter((f) => f.value !== project.ratio).map((f) => <button key={f.value} className="btn small" disabled={refazendo} onClick={() => refaz(f.value, project.modelo.cor)}><RefreshCw size={13} /> {f.label}</button>)}
      </div>
      <div className="cores-modelo">
        {def?.cores.filter((c) => c.id !== project.modelo.cor).map((c) => (
          <button key={c.id} disabled={refazendo} onClick={() => refaz(FORMATOS.some((f) => f.value === project.ratio) ? project.ratio : '9:16', c.id)}><i style={{ background: `linear-gradient(135deg, ${c.fundo2} 50%, ${c.forte} 50%)` }} />{c.nome}</button>
        ))}
      </div>
    </>
  );
}

export default function ModeloPanel() {
  const deModelo = useStore((s) => !!s.project.modelo && !!modeloDef(s.project.modelo.id));
  const aba = useStore((s) => s.modeloAba);
  if (!deModelo) return <><div className="hint" style={{ marginBottom: 10 }}>Escolher um modelo cria um projeto novo. O atual fica salvo.</div><GaleriaModelos /></>;
  return (
    <>
      <div style={{ marginBottom: 10 }}><Seg value={aba} options={[{ value: 'preencher', label: 'Preencher' }, { value: 'galeria', label: 'Outros modelos' }]} onChange={(v) => useStore.setState({ modeloAba: v })} /></div>
      {aba === 'preencher' ? <Preencher /> : <GaleriaModelos />}
    </>
  );
}
