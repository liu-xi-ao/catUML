import sponserCode from '../assets/sponserCode.jpg';
import surprise from '../assets/surprise.webp';

/**
 * @param onClose 收起弹窗
 * @returns 静态赞赏码弹窗：不联网、不校验金额
 */
export function TipDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
    return (
        <div className="overlay overlay-under-titlebar tip-overlay" onClick={onClose}>
            <div className="dialog tip-dialog" role="dialog" aria-modal="true" aria-label="打赏作者" onClick={event => event.stopPropagation()}>
                <div className="tip-head">
                    <span>打赏作者</span>
                    <button type="button" className="tip-close" title="收起" onClick={onClose}>✕</button>
                </div>
                <img className="tip-surprise" src={surprise} alt="" width={108} height={108} />
                <p className="tip-note">如果觉得好用就给作者一些鼓励吧</p>
                <img className="tip-code" src={sponserCode} alt="微信赞赏码" width={210} height={197} />
            </div>
        </div>
    );
}
