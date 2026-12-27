import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/*
 * 更新说明（release notes）按 markdown 渲染。
 *
 * 不接语法高亮：那是一个比 markdown 解析器大得多的依赖（shiki 自带一堆语法文件），
 * 而这里要的是「表格能对齐、代码能缩进、列表有项目符号」——gfm 已经够了。
 *
 * react-markdown 默认不认 HTML、也不执行脚本，更新说明里写的 <script> 只会被当文本，
 * 所以这条路径不需要再“消毒”一次。
 */
export function Markdown({ text }: { text: string }): React.JSX.Element {
    return (
        <div className="md">
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    /* 外链一律新开：这是桌面端，原地跳走就回不来了 */
                    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
                    /* 代码块与行内代码共用这一个入口，靠有没有语言名区分 */
                    code: ({ className, children }) =>
                        className
                            ? <code className="block">{children}</code>
                            : <code className="inline">{children}</code>,
                    pre: ({ children }) => <pre className="code">{children}</pre>,
                }}
            >
                {text}
            </ReactMarkdown>
        </div>
    );
}
