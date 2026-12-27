import { ActivityPanel } from './ActivityPanel.tsx';
import { ClassPanel } from './ClassPanel.tsx';
import { SequencePanel } from './SequencePanel.tsx';
import { UsecasePanel } from './UsecasePanel.tsx';
import type { ManualState } from '../diagrams.ts';

/**
 * @param manual 手改工作区状态
 * @returns 对应图种的手改面板；ER 手改也走用例面板
 */
export function ManualWorkspace({ manual }: { manual: ManualState }): React.JSX.Element {
    switch (manual.kind) {
        case 'class':
            return <ClassPanel manual={manual} />;
        case 'sequence':
            return <SequencePanel manual={manual} />;
        case 'activity':
        case 'flow':
            return <ActivityPanel manual={manual} />;
        case 'usecase':
            return <UsecasePanel manual={manual} />;
        default:
            return <UsecasePanel manual={manual} />;
    }
}
