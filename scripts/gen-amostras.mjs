// Gera as amostras dos testes de interface em %TEMP%/munnin-cut-test (o Windows apaga essa pasta de tempos em tempos).
// A fala vem da voz em português do próprio Windows. Só falta o HEIC de iPhone (v18), que precisa de uma foto de verdade.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FF = path.resolve('resources/bin/ffmpeg.exe'), FP = path.resolve('resources/bin/ffprobe.exe');
const DIR = path.join(os.tmpdir(), 'munnin-cut-test'), p = (...n) => path.join(DIR, ...n);
for (const d of ['voz', 'v18', 'v110', 'v111', 'resil/sub']) fs.mkdirSync(p(d), { recursive: true });
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a], { stdio: ['ignore', 'ignore', 'inherit'] });
const dur = (f) => Number(execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

const frases = ['Olá, pessoal, sejam bem-vindos.', 'O culto de domingo começa às sete da noite, e você é o nosso convidado especial.', 'Muito obrigado e até a próxima.'];
const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoiceByHints('NotSet','NotSet',0,[Globalization.CultureInfo]'pt-BR'); ${frases.map((f, i) => `$s.SetOutputToWaveFile('${p(`voz/f${i}.wav`)}'); $s.Speak('${f}');`).join(' ')} $s.Dispose()`;
execFileSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, stdio: 'ignore' });
// voz exatamente em 1,24–3,16 · 3,96–7,97 · 8,78–10,20 s (o que o autotest-v111 confere)
const janelas = [[1.24, 3.16], [3.96, 7.97], [8.78, 10.2]];
janelas.forEach(([a, b], i) => {
  ff('-i', p(`voz/f${i}.wav`), '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse', p(`voz/l${i}.wav`));
  ff('-i', p(`voz/l${i}.wav`), '-af', `atempo=${Math.max(0.5, dur(p(`voz/l${i}.wav`)) / (b - a)).toFixed(4)},aresample=48000`, p(`voz/j${i}.wav`));
});
ff(...janelas.flatMap((_, i) => ['-i', p(`voz/j${i}.wav`)]), '-filter_complex', `${janelas.map(([a], i) => `[${i}:a]adelay=${Math.round(a * 1000)}:all=1[a${i}]`).join(';')};[a0][a1][a2]amix=inputs=3:normalize=0,apad,atrim=0:10.2,volume=1.5`, '-ac', '2', p('fala.wav'));
const comVideo = (saida, af, tam = '1280x720', video = 'testsrc2') => ff('-f', 'lavfi', '-i', `${video}=s=${tam}:r=30:d=10.2`, '-i', p('fala.wav'), ...(af ? ['-af', af] : []), '-t', '10.2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', saida);
comVideo(p('v111/fala.mp4')); fs.copyFileSync(p('v111/fala.mp4'), p('falado.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc2=s=864x1080:r=30:d=30.6', '-stream_loop', '2', '-i', p('fala.wav'), '-f', 'lavfi', '-i', 'anoisesrc=color=brown:amplitude=0.05:d=30.6:r=48000', '-filter_complex', '[1:a][2:a]amix=inputs=2:normalize=0[a]', '-map', '0:v', '-map', '[a]', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', p('voz/fala_ruidosa.mp4'));
fs.copyFileSync(p('voz/fala_ruidosa.mp4'), p('voz/fala_cache_teste.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc=s=1280x720:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=330:d=3', '-pix_fmt', 'yuv420p', '-shortest', p('v111/intro.mp4'));
ff('-f', 'lavfi', '-i', 'mandelbrot=s=800x800', '-frames:v', '1', p('v111/q1.png'));
// 1 s de som · 1,5 s de silêncio · 1 s · 0,8 s · 1 s
ff('-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*300*t)*(lt(t,1)+between(t,2.5,3.5)+gte(t,4.3))':d=5.3:s=48000", p('v110/pausas.wav'));
ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=5.3', '-i', p('v110/pausas.wav'), '-pix_fmt', 'yuv420p', '-c:a', 'aac', p('v110/pausas.mp4'));
fs.mkdirSync(p('v110/lote'), { recursive: true });
ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=7', '-start_number', '1', p('v110/lote/img_%02d.png'));
ff('-f', 'lavfi', '-i', 'color=white:s=800x600', '-vf', 'drawbox=200:150:400:300:0xd02030:fill,drawbox=250:200:100:50:0x2050e0:fill,drawbox=350:250:100:100:white:fill', '-frames:v', '1', p('v18/produto.png'));
ff('-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=5', '-f', 'lavfi', '-i', 'sine=d=5', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1', '-shortest', p('v18/hdr.mov'));
fs.copyFileSync(p('c.png'), p('resil/post.png'));
// as mesmas quatro cores em foto, vídeo HD etiquetado, vídeo HD sem etiqueta e vídeo pequeno sem etiqueta (autotest-v114)
ff('-f', 'lavfi', '-i', 'color=0xc83232:s=1920x1080', '-vf', 'drawbox=480:0:480:1080:0x32a050:fill,drawbox=960:0:480:1080:0x3250c8:fill,drawbox=1440:0:480:1080:0xd8a878:fill', '-frames:v', '1', p('cores.png'));
for (const [n, m, tam, etiqueta] of [['cores709', 'bt709', '1920:1080', true], ['coreshd', 'bt709', '1280:720', false], ['coressd', 'bt601', '640:360', false]]) {
  ff('-loop', '1', '-t', '3', '-i', p('cores.png'), '-vf', `scale=${tam}:out_color_matrix=${m}:out_range=tv,format=yuv420p,setparams=${etiqueta ? 'colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv' : 'colorspace=unknown:color_primaries=unknown:color_trc=unknown:range=unknown'}`, '-r', '30', '-c:v', 'libx264', '-crf', '12', p(`${n}.mp4`));
}
console.log('amostras em', DIR);
