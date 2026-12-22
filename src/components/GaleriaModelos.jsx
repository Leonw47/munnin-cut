// Galeria dos modelos prontos (tela inicial e aba "Modelos"): prévia animada ao passar o mouse, formato e cores antes de criar.
import React, { useEffect, useRef, useState } from 'react';
import { LayoutTemplate, Loader2 } from 'lucide-react';
import { useStore } from '../store.js';
import { MODELOS, MODELO_CATS, FORMATOS_MODELO } from '../shared/modelos.js';
import { preparaModelo, previaDoModelo, criaDoModelo } from '../engine/modelos.js';
import { vagasDe, camposDe } from '../shared/vaga.js';
import { projectDuration, fmtTime } from '../shared/timeline.js';
import { saveNow } from '../autosave.js';
import { Modal, Seg } from './ui.jsx';

const razao = (f) => { const [a, b] = f.split(':').map(Number); return a / b; };
export const FORMATOS = [{ value: '9:16', label: 'Vertical' }, { value: '1:1', label: 'Quadrado' }, { value: '16:9', label: 'Horizontal' }];

/** Prévia desenhada: parada no quadro de capa, ou tocando em repetição. */
function Previa({ id, formato, cor = null, largura, tocando, aoPreparar }) {
  const ref = useRef(null), est = useRef(null);
  const [visivel, setVisivel] = useState(false), [pronto, setPronto] = useState(0);
  const w = largura, h = Math.round(largura / razao(formato));
  const capa = MODELOS.find((m) => m.id === id).capa;
  useEffect(() => {   // só prepara o que aparece na tela
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisivel(true); io.disconnect(); } });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visivel) return undefined;
    let vale = true;
    est.current = null;
    preparaModelo(id, formato, cor).then((p) => {
      if (!vale || !ref.current) return;
      est.current = { draw: previaDoModelo(p, ref.current), D: projectDuration(p) };
      est.current.draw(capa);
      aoPreparar?.(p);
      setPronto((n) => n + 1);
    }).catch((e) => console.error(e));
    return () => { vale = false; };
  }, [visivel, id, formato, cor, w]);
  useEffect(() => {
    if (!tocando || !est.current) return undefined;
    const { draw, D } = est.current, t0 = performance.now();
    let raf, ult = 0;
    const passo = (now) => {
      raf = requestAnimationFrame(passo);
      if (now - ult < 38) return;
      ult = now;
      draw(((now - t0) / 1000) % D);
    };
    raf = requestAnimationFrame(passo);
    return () => { cancelAnimationFrame(raf); est.current?.draw(capa); };
  }, [tocando, pronto]);
  return <canvas ref={ref} width={w} height={h} />;
}

/** Cria o projeto e abre no editor, com a aba de preencher na frente. montar: () => Promise<projeto> */
export async function abreModelo(montar) {
  const s = useStore.getState();
  if (s.project) await saveNow();
  s.openEditor(await montar());
  useStore.setState({ leftTab: 'modelos', modeloAba: 'preencher' });
  const primeira = vagasDe(useStore.getState().project)[0];
  if (primeira) useStore.getState().mostraClipe(primeira.id);
  await saveNow({ force: true });
}

function Escolha({ id, formato0, onClose }) {
  const def = MODELOS.find((m) => m.id === id);
  const [formato, setFormato] = useState(formato0);
  const [cor, setCor] = useState(def.cores[0].id);
  const [info, setInfo] = useState(null);
  const [criando, setCriando] = useState(false);
  const criar = async () => {
    setCriando(true);
    try { onClose(); await abreModelo(() => criaDoModelo(id, formato, cor)); } catch (e) { useStore.getState().toastMsg(`Não foi possível criar: ${e.message}`, 'err', 6000); }
  };
  const larg = { '9:16': 225, '1:1': 320, '16:9': 400 }[formato];
  return (
    <Modal title={def.nome} onClose={onClose} width={720} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={criando} onClick={criar}>{criando ? <Loader2 size={15} className="spin" /> : <LayoutTemplate size={15} />} Usar este modelo</button>
    </>}>
      <div className="modelo-abrir">
        <Previa key={formato} id={id} formato={formato} cor={cor} largura={larg} tocando aoPreparar={(p) => setInfo({ v: vagasDe(p).length, t: camposDe(p).length, d: projectDuration(p) })} />
        <div className="lado">
          <div>{def.desc}.</div>
          <div><div className="lp-section-title" style={{ marginTop: 0 }}>Formato</div><Seg value={formato} options={FORMATOS} onChange={setFormato} /></div>
          <div>
            <div className="lp-section-title" style={{ marginTop: 0 }}>Cores</div>
            <div className="cores-modelo">
              {def.cores.map((c) => (
                <button key={c.id} className={cor === c.id ? 'on' : ''} onClick={() => setCor(c.id)}><i style={{ background: `linear-gradient(135deg, ${c.fundo2} 50%, ${c.forte} 50%)` }} />{c.nome}</button>
              ))}
            </div>
          </div>
          {info && <div className="hint">{fmtTime(info.d)} · {info.v} {info.v === 1 ? 'área' : 'áreas'} de foto ou vídeo · {info.t} textos. Depois de criado, tudo pode ser mudado: textos, cores, animações e transições.</div>}
        </div>
      </div>
    </Modal>
  );
}

export default function GaleriaModelos({ resumida = false }) {
  const [cat, setCat] = useState('todos');
  const [formato, setFormato] = useState(() => { try { const f = localStorage.getItem('mc.modeloFormato'); return FORMATOS_MODELO.includes(f) ? f : '9:16'; } catch { return '9:16'; } });
  const [todos, setTodos] = useState(!resumida);
  const [sobre, setSobre] = useState(null);
  const [aberto, setAberto] = useState(null);
  const mudaFormato = (f) => { setFormato(f); try { localStorage.setItem('mc.modeloFormato', f); } catch { /* ignora */ } };
  const lista = MODELOS.filter((m) => cat === 'todos' || m.cat === cat);
  return (
    <>
      <div className="modelos-topo">
        {resumida && <div className="lp-section-title">Modelos prontos</div>}
        <div className="cats">{MODELO_CATS.map((c) => <button key={c.id} className={`cat-chip ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>)}</div>
        <Seg value={formato} options={FORMATOS} onChange={mudaFormato} />
        {resumida && <button className="btn small" onClick={() => setTodos(!todos)}>{todos ? 'Mostrar menos' : 'Ver todos'}</button>}
      </div>
      <div className={`modelos ${formato === '16:9' ? 'deitado' : ''} ${todos ? '' : 'linha'}`}>
        {lista.map((m) => (
          <button key={m.id} className="modelo" onClick={() => setAberto(m.id)} onPointerEnter={() => setSobre(m.id)} onPointerLeave={() => setSobre(null)}>
            <span className="tela"><Previa key={formato} id={m.id} formato={formato} largura={formato === '16:9' ? 320 : 200} tocando={sobre === m.id && !aberto} /></span>
            <div className="nome">{m.nome}</div>
            <div className="desc">{m.desc}</div>
          </button>
        ))}
      </div>
      {aberto && <Escolha id={aberto} formato0={formato} onClose={() => setAberto(null)} />}
    </>
  );
}
