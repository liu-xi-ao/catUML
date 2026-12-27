import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startDiagrams } from './diagrams.ts';
import { restoreRouting, restoreSeqObjMode } from './umlTool/styleStore.ts';
import './styles.css';

/* 先起扫描、后画：轮询是异步的，让它在 React 挂载之前就出发，界面一出现往往已经有图了 */
startDiagrams();
/* 上次在样式页选的走线来路与顺序图对象呈现档装回全局常量：之后的渲染（含「＋新图」）跟着它走 */
restoreRouting();
restoreSeqObjMode();

const root = document.getElementById('root');
if (!root) throw new Error('index.html 里没有 #root');

createRoot(root).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
