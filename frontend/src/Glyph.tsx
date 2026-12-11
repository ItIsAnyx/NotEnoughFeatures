import { useId } from 'react';
import { Blocks, Bot, MessageSquareText, ScrollText } from 'lucide-react';
import type { Kind } from './graph';

const inks = {
  dataset: ['#e2ccff', '#a989ff', '#6540d6'],
  target: ['#c6efff', '#5cb6ff', '#2857dc'],
  split: ['#bdfff6', '#38d5be', '#128878'],
  holdout: ['#bdfff6', '#38d5be', '#128878'],
  logistic: ['#ffd6e6', '#ff83ad', '#bd3970'],
  forest: ['#e5ffaf', '#9ad455', '#488339'],
  neighbors: ['#ffe5b5', '#ffc674', '#b37c3f'],
  train: ['#ffe4ab', '#ff9e4c', '#e45120'],
  metrics: ['#cce8ff', '#73a3ff', '#4154cf'],
  table: ['#f9dbff', '#d894f6', '#8b4bd8'],
};

export function Glyph({ kind: variant }: { kind: Kind }) {
  const kind = variant === 'save' || variant === 'regressionSample' || variant === 'clusterSample' ? 'dataset' :
    variant === 'regressionMetrics' || variant === 'clusterMetrics' ? 'metrics' :
    variant === 'fit' || variant === 'predict' ? 'train' :
    variant === 'outliers' || variant === 'duplicates' || variant === 'cast' || variant === 'missing' || variant === 'columns' || variant === 'oneHot'
      ? 'target' : variant;
  const id = useId();
  if (kind === 'systemPrompt') return <MessageSquareText className="glyph" color="#b7c9fa" aria-hidden="true"/>;
  if (kind === 'aiLog') return <ScrollText className="glyph" color="#9ad9b6" aria-hidden="true"/>;
  if (kind === 'ollama' || kind === 'openai' || kind === 'chat')
    return <Bot className="glyph" color="#dcb0f1" aria-hidden="true"/>;
  const ink = inks[kind as keyof typeof inks];
  if (!ink) return <Blocks className="glyph" color="#b5c6e8" aria-hidden="true"/>;
  const [light, mid, dark] = ink;
  const fill = 'url(#' + id + ')';
  const side = 'url(#' + id + '-side)';
  return (
    <svg className="glyph" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor={light}/><stop offset=".58" stopColor={mid}/><stop offset="1" stopColor={dark}/>
        </linearGradient>
        <linearGradient id={id + '-side'}>
          <stop stopColor={dark}/><stop offset=".3" stopColor={mid}/><stop offset="1" stopColor={dark}/>
        </linearGradient>
      </defs>
      {kind === 'dataset' && [35, 23, 11].map(y => (
        <g key={y} transform={'translate(0 ' + y + ')'}>
          <path d="M10 6v10a22 8 0 0 0 44 0V6" fill={side} stroke={dark}/>
          <ellipse cx="32" cy="6" rx="22" ry="8" fill={fill} stroke={light} strokeWidth=".9"/>
          <circle cx="45" cy="17" r="1.6" fill={light}/>
        </g>
      ))}
      {kind === 'target' && <>
        {[24, 15, 6].map(r => <circle key={r} cx="29" cy="35" r={r} stroke={fill} strokeWidth="5"/>)}
        <path d="M29 35 51 13" stroke={light} strokeWidth="4" strokeLinecap="round"/>
        <path d="m42 22 1-10 10-9 1 8 8 1-10 10z" fill={fill}/>
      </>}
      {(kind === 'split' || kind === 'holdout') && <>
        <path d="M8 32h12c15 0 4-18 21-18h8M20 32c15 0 4 18 21 18h8" stroke={fill} strokeWidth="6" strokeLinecap="round"/>
        {[[10,32],[50,14],[50,50]].map(([x,y]) =>
          <rect key={y} x={x-8} y={y-8} width="16" height="16" rx="5" fill={fill} stroke={light} strokeWidth="1.2"/>)}
      </>}
      {kind === 'logistic' && <>
        <path d="M7 9v46h50" stroke={mid} opacity=".55" strokeWidth="2.5" strokeLinecap="round"/>
        <path d="M11 45C45 45 17 15 53 15" stroke={fill} strokeWidth="5.5" strokeLinecap="round"/>
        {[[16,35],[24,25],[42,39],[49,28],[19,52],[40,10]].map(([x,y]) =>
          <circle key={x} cx={x} cy={y} r="2.7" fill={light}/>)}
      </>}
      {kind === 'forest' && <>
        {[[17,9,0.76],[47,11,0.72],[32,5,1]].map(([x,y,s]) =>
          <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
            <path d="M0 38v14" stroke={mid} strokeWidth="5" strokeLinecap="round"/>
            <path d="M0 0-13 20h6l-11 13h7l-11 12h44L11 33h7L7 20h6z" fill={fill} stroke={dark} strokeLinejoin="round"/>
            <path d="M0 1v43h21L10 32h7L6 19h6z" fill={dark} opacity=".33"/>
          </g>)}
      </>}
      {kind === 'neighbors' && <>
        <path d="M16 16l17 15 16-12M33 31L19 49m14-18 17 16" stroke={mid} strokeWidth="3" strokeLinecap="round"/>
        {[[16, 16], [49, 19], [19, 49], [50, 47]].map(([x, y]) =>
          <circle key={x} cx={x} cy={y} r={6} fill={fill}/>)}
        <circle cx="33" cy="31" r="9" fill={light}/>
      </>}
      {kind === 'train' && [39, 27, 15].map(y =>
        <g key={y} transform={'translate(0 ' + y + ')'}>
          <path d="m5 4 27 13L59 4v6L32 23 5 10z" fill={side}/>
          <path d="M5 4 32-9 59 4 32 17z" stroke={light} strokeLinejoin="round" fill={fill}/>
        </g>)}
      {kind === 'metrics' && [22, 38, 50].map((height, i) =>
        <g key={i} transform={'translate(' + (7 + 18*i) + ' ' + (57-height) + ')'}>
          <rect width="14" height={height} rx="4" fill={fill}/>
          <rect y="1" width="14" height="5" rx="2.5" fill={light} opacity=".6"/>
        </g>)}
      {kind === 'table' && <>
        <rect x="7" y="12" width="50" height="44" rx="8" fill={side}/>
        <rect x="7" y="8" width="50" height="44" rx="8" fill={fill}/>
        <path d="M7 16a8 8 0 0 1 8-8h34a8 8 0 0 1 8 8v4H7z" fill={light}/>
        <path d="M7 20h50M8 31h48M8 41h48M25 20v32M41 20v32" stroke="#46285f" strokeOpacity=".53" strokeWidth="2"/>
      </>}
    </svg>
  );
}

export function Logo() {
  return <div className="logo" aria-label="NotEnoughFeatures">
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M3 25V9l8 5v13m2-15V4l7 5v10m2 2V6l7 5v16z" stroke="currentColor" fill="currentColor" strokeLinejoin="round" strokeWidth="2"/>
    </svg>
    <span>NotEnoughFeatures</span>
  </div>;
}
