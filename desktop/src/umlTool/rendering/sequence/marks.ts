/* 仅供手改位移和存盘读回使用；类名允许追加样式角色。 */
export const participant = {
    group: /<g\b[^>]*\bdata-et="participant"[^>]*>/g,
};
export const lifeline = {
    line: /<line\b[^>]*\bclass="actor-line[^"]*"[^>]*>/g,
};
export const message = {
    line: /<(?:line|path)\b[^>]*\bclass="messageLine[01](?: [^"]*)?"[^>]*>/g,
    text: /<text\b[^>]*\bclass="messageText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g,
};

const rect = /<rect\b[^>]*\bclass="rect(?: [^"]*)?"[^>]*>/g;
const edge = /<line\b[^>]*\bclass="loopLine[^"]*"[^>]*>/g;
export const fragment = {
    group: /<g\b[^>]*\bdata-et="control-structure"[^>]*>/g,
    rect, edge, frame: new RegExp(`${edge.source}|${rect.source}`, 'g'),
    label: /<polygon\b[^>]*\bclass="labelBox[^"]*"[^>]*>/g,
    labelText: /<text\b[^>]*\bclass="labelText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g,
    title: /<text\b[^>]*\bclass="(?:loopText|sectionTitle)(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g,
};
