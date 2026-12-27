/*
 * 类/接口的设置弹窗：名字与种类并一行，属性与方法分两页签，点「确定」一起落到模型上。
 * 属性表格：可见性 / 名字 / 类型；方法共用一张表：可见性、方法名、返回类型三格 Excel 式纵跨
 * 该方法的全部参数行，参数逐行挂在右侧长成一棵树。两类各一仓，加行/删行互不掺和；
 * 画布上只留删除钮，双击元素才进这里。
 * 取消/点遮罩/Esc 都原样退出，不动模型。
 */

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { classDraftOf, type ClassDraft, type ClassMember, type ClassNode, type Visibility } from '../umlTool/editor/classEditor.ts';
import { SuggestionCombo } from './SuggestionCombo.tsx';

/** 弹窗里的一行属性：key 只给 React 认行（删除中间一行时输入框不会串位） */
type AttrRow = { key: number; visibility: Visibility; name: string; type: string };
/** 方法里的一个参数：名字与类型各一格 */
type ParamRow = { key: number; name: string; type: string };
/** 弹窗里的一行方法：方法名、返回类型，参数各占一行 */
type MethodRow = { key: number; visibility: Visibility; name: string; params: ParamRow[]; returns: string };

/**
 * 一条属性正文拆两格：`名字 : 类型`
 * @param text 成员正文 @returns 名字与类型；没有冒号时类型留空
 */
function splitAttr(text: string): { name: string; type: string } {
    const at = text.indexOf(':');
    return at < 0 ? { name: text.trim(), type: '' }
        : { name: text.slice(0, at).trim(), type: text.slice(at + 1).trim() };
}

/**
 * 一条方法正文拆开：`方法名(参数名 : 参数类型, …) : 返回类型`。
 * 老图里的参数没有名字（只写类型），那一段就落在参数类型上
 * @param text 成员正文 @returns 方法名、参数表与返回类型
 */
function splitMethod(text: string): { name: string; params: { name: string; type: string }[]; returns: string } {
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    const name = open >= 0 ? text.slice(0, open).trim() : text.trim();
    const inside = open >= 0 && close > open ? text.slice(open + 1, close) : '';
    const tail = close >= 0 ? text.slice(close + 1).replace(/^\s*:\s*/, '').trim() : '';
    const params = inside.split(',').map(one => one.trim()).filter(Boolean).map(raw => {
        const at = raw.indexOf(':');
        return at < 0 ? { name: '', type: raw }
            : { name: raw.slice(0, at).trim(), type: raw.slice(at + 1).trim() };
    });
    return { name, params, returns: tail };
}

/** 属性类型先给常见几档，再接图上已有的类名（接口不算）；输入随打随筛，没筛到也不拦 */
const COMMON_TYPES = [
    'String', 'int', 'long', 'double', 'float', 'boolean', 'char', 'byte', 'short','void',
    'Integer', 'Long', 'Double', 'Boolean', 'Object',
    'Date', 'LocalDate', 'LocalDateTime', 'Instant',
    'List', 'Set', 'Map', 'Collection', 'Optional', 'UUID', 'BigDecimal',
];

/**
 * 类/接口设置弹窗
 * @param node 哪颗类（弹窗初值）
 * @param onCancel 取消：不动模型退出
 * @param onApply 确定：返回问题就留在弹窗里，返回 null 由调用方关窗
 * @returns 模态框
 */
export function ClassSettingsDialog({ node, classes, onCancel, onApply }: {
    node: ClassNode;
    classes: readonly ClassNode[];
    onCancel: () => void;
    onApply: (draft: ClassDraft) => string | null;
}): React.JSX.Element {
    const initial = classDraftOf(node);
    /* 预测候选：常见类型在前，图里已有的类名在后（接口不算）；不分大小写去重 */
    const typeOptions = useMemo(() => {
        const seen = new Set<string>();
        const out: string[] = [];
        const push = (text: string): void => {
            const key = text.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            out.push(text);
        };
        for (const type of COMMON_TYPES) push(type);
        for (const name of classes.filter(c => c.kind !== 'interface').map(c => c.name)
            .sort((one, other) => one.localeCompare(other))) push(name);
        return out;
    }, [classes]);
    /* 属性、方法各一仓；key 跨两仓连续编，后头加行才不会跟现成的行撞号 */
    const attrInit = initial.members.filter(m => !m.text.includes('('));
    const methodInit = initial.members.filter(m => m.text.includes('('));
    const nextKey = useRef(0);
    const [name, setName] = useState(initial.name);
    const [kind, setKind] = useState(initial.kind);
    const [attrs, setAttrs] = useState<AttrRow[]>(() => attrInit.map(m => ({
        key: nextKey.current++, visibility: m.visibility, ...splitAttr(m.text),
    })));
    const [methods, setMethods] = useState<MethodRow[]>(() => methodInit.map(m => {
        const split = splitMethod(m.text);
        return {
            key: nextKey.current++, visibility: m.visibility, name: split.name, returns: split.returns,
            params: split.params.map(param => ({ key: nextKey.current++, ...param })),
        };
    }));
    const [problem, setProblem] = useState<string | null>(null);
    /** 属性 / 方法分页：两张表不同时占地方，点哪个看哪个 */
    const [tab, setTab] = useState<'attr' | 'method'>('attr');
    const nameRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => { nameRef.current?.focus(); }, []);
    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onCancel(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    /** @returns 无：在属性表尾加一行空属性 */
    const addAttrRow = (): void => {
        setProblem(null);
        setAttrs(list => [...list, { key: nextKey.current++, visibility: '+', name: '', type: '' }]);
    };
    /** @returns 无：在方法表尾加一个空方法 */
    const addMethodRow = (): void => {
        setProblem(null);
        setMethods(list => [...list, { key: nextKey.current++, visibility: '+', name: '', params: [], returns: '' }]);
    };
    /** @param key 哪一行 @param patch 改哪几样 @returns 无 */
    const patchAttr = (key: number, patch: Partial<AttrRow>): void => {
        setProblem(null);
        setAttrs(list => list.map(row => row.key === key ? { ...row, ...patch } : row));
    };
    /** @param key 哪一行 @param patch 改哪几样 @returns 无 */
    const patchMethod = (key: number, patch: Partial<Pick<MethodRow, 'visibility' | 'name' | 'returns'>>): void => {
        setProblem(null);
        setMethods(list => list.map(row => row.key === key ? { ...row, ...patch } : row));
    };
    /** @param methodKey 哪个方法 @returns 无：在参数表尾加一行 */
    const addParam = (methodKey: number): void => {
        setProblem(null);
        setMethods(list => list.map(row => row.key === methodKey
            ? { ...row, params: [...row.params, { key: nextKey.current++, name: '', type: '' }] }
            : row));
    };
    /** @param methodKey 哪个方法 @param index 插在哪一行后面 @returns 无：在这一行下面插一个空参数 */
    const addParamBelow = (methodKey: number, index: number): void => {
        setProblem(null);
        setMethods(list => list.map(row => row.key === methodKey
            ? { ...row, params: [...row.params.slice(0, index + 1), { key: nextKey.current++, name: '', type: '' }, ...row.params.slice(index + 1)] }
            : row));
    };
    /** @param methodKey 哪个方法 @param paramKey 哪个参数 @param patch 改哪几样 @returns 无 */
    const patchParam = (methodKey: number, paramKey: number, patch: Partial<Pick<ParamRow, 'name' | 'type'>>): void => {
        setProblem(null);
        setMethods(list => list.map(row => row.key === methodKey
            ? { ...row, params: row.params.map(param => param.key === paramKey ? { ...param, ...patch } : param) }
            : row));
    };
    /** @param methodKey 哪个方法 @param paramKey 哪个参数 @returns 无：删掉这一行参数 */
    const removeParam = (methodKey: number, paramKey: number): void => {
        setProblem(null);
        setMethods(list => list.map(row => row.key === methodKey
            ? { ...row, params: row.params.filter(param => param.key !== paramKey) }
            : row));
    };

    /**
     * 两仓草稿拼回成员表：空行丢掉，属性名/方法签名不能空，方法签名必须带括号
     * @returns 成员表；有问题时返回问题
     */
    const membersOf = (): { members: ClassMember[] } | { problem: string } => {
        const members: ClassMember[] = [];
        for (const row of attrs) {
            const attrName = row.name.trim(), type = row.type.trim();
            if (!attrName) {
                if (type) return { problem: '属性名不能为空' };
                continue;
            }
            members.push({ visibility: row.visibility, text: type ? `${attrName} : ${type}` : attrName });
        }
        for (const row of methods) {
            const methodName = row.name.trim(), returns = row.returns.trim();
            if (!methodName) {
                if (row.params.some(param => param.name.trim() || param.type.trim()) || returns)
                    return { problem: '方法名不能为空' };
                continue;
            }
            if (/[\s()]/.test(methodName)) return { problem: '方法名不能带空白或括号' };
            const inside = row.params.map(param => {
                const paramName = param.name.trim(), type = param.type.trim();
                return paramName && type ? `${paramName} : ${type}` : paramName || type;
            }).filter(Boolean).join(', ');
            members.push({
                visibility: row.visibility,
                text: `${methodName}(${inside})${returns ? ` : ${returns}` : ''}`,
            });
        }
        return { members };
    };

    /** @returns 无：把草稿交上去，问题留在弹窗里 */
    const submit = (): void => {
        const built = membersOf();
        if ('problem' in built) { setProblem(built.problem); return; }
        setProblem(onApply({ name, kind, members: built.members }));
    };

    return (
        <div className="overlay overlay-under-titlebar" onClick={onCancel}>
            <div className="dialog dialog-wide cls-settings" onClick={event => event.stopPropagation()}>
                <h3>{kind === 'interface' ? '接口设置' : '类设置'}</h3>
                <div className="cls-name-row">
                    <label className="cls-inline" htmlFor="cls-settings-name">
                        <span className="dialog-label">名字</span>
                        <input id="cls-settings-name" ref={nameRef} value={name}
                            onChange={event => { setName(event.target.value); setProblem(null); }} />
                    </label>
                    <label className="cls-inline cls-inline-kind" htmlFor="cls-settings-kind">
                        <span className="dialog-label">种类</span>
                        <select id="cls-settings-kind" value={kind}
                            onChange={event => { setKind(event.target.value as ClassNode['kind']); setProblem(null); }}>
                            <option value="class">类</option>
                            <option value="interface">接口</option>
                        </select>
                    </label>
                </div>

                <div className="cls-settings-section">
                    <div className="cls-tabs">
                        <div className="cls-tabbar" role="tablist">
                            <button type="button" role="tab" aria-selected={tab === 'attr'}
                                className={`cls-tab${tab === 'attr' ? ' cls-tab-on' : ''}`}
                                onClick={() => { setTab('attr'); setProblem(null); }}>属性</button>
                            <button type="button" role="tab" aria-selected={tab === 'method'}
                                className={`cls-tab${tab === 'method' ? ' cls-tab-on' : ''}`}
                                onClick={() => { setTab('method'); setProblem(null); }}>方法</button>
                        </div>
                        <button type="button" className="btn btn-mini"
                            onClick={tab === 'attr' ? addAttrRow : addMethodRow}>{tab === 'attr' ? '＋属性' : '＋方法'}</button>
                    </div>
                    {tab === 'attr' ? <div className="cls-table-wrap">
                        <table className="cls-grid cls-grid-attrs">
                            <thead>
                                <tr><th>可见性</th><th>名字</th><th>类型</th><th /></tr>
                            </thead>
                            <tbody>
                                {attrs.length === 0 &&
                                    <tr><td colSpan={4} className="cls-grid-empty">还没有属性。</td></tr>}
                                {attrs.map(row => (
                                    <tr key={row.key}>
                                        <td>
                                            <select value={row.visibility} title="点击选择"
                                                onChange={event => patchAttr(row.key, { visibility: event.target.value as Visibility })}>
                                                <option value="+">公有</option>
                                                <option value="-">私有</option>
                                                <option value="#">保护</option>
                                            </select>
                                        </td>
                                        <td>
                                            <input value={row.name} placeholder="如 id"
                                                onChange={event => patchAttr(row.key, { name: event.target.value })} />
                                        </td>
                                        <td>
                                            <SuggestionCombo value={row.type} suggestions={typeOptions}
                                                onChange={value => patchAttr(row.key, { type: value })} />
                                        </td>
                                        <td className="cls-grid-act">
                                            <button type="button" className="cls-member-del" title="删掉这一行"
                                                onClick={() => { setProblem(null); setAttrs(list => list.filter(one => one.key !== row.key)); }}>×</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div> : <div className="cls-methods">
                        {methods.length === 0 && <p className="cls-empty">还没有方法。</p>}
                        {methods.length > 0 &&
                            <table className="cls-grid cls-grid-method">
                                <thead>
                                    <tr><th>可见性</th><th>方法名</th><th>返回类型</th><th>参数名</th><th>参数类型</th><th /></tr>
                                </thead>
                                <tbody>
                                    {/* 所有方法同吃一张表：每个方法前三格 Excel 式纵跨它全部参数行，参数逐行长在右边 */}
                                    {methods.map(row => {
                                        const span = Math.max(row.params.length, 1);
                                        return (
                                            <Fragment key={row.key}>
                                                {(row.params.length === 0 ? [null] : row.params).map((param, index) => (
                                                    <tr key={param?.key ?? 'empty'}>
                                                        {index === 0 && <>
                                                            <td rowSpan={span}>
                                                                <select value={row.visibility} title="点击选择"
                                                                    onChange={event => patchMethod(row.key, { visibility: event.target.value as Visibility })}>
                                                                    <option value="+">公有</option>
                                                                    <option value="-">私有</option>
                                                                    <option value="#">保护</option>
                                                                </select>
                                                            </td>
                                                            <td rowSpan={span}>
                                                                <input value={row.name}
                                                                    onChange={event => patchMethod(row.key, { name: event.target.value })} />
                                                            </td>
                                                            <td rowSpan={span}>
                                                                <SuggestionCombo value={row.returns} suggestions={typeOptions}
                                                                    onChange={value => patchMethod(row.key, { returns: value })} />
                                                            </td>
                                                        </>}
                                                        {param
                                                            ? <>
                                                                <td className="cls-cell-param-name">
                                                                    <span className="cls-param-name">
                                                                        <button type="button" className="cls-corner-btn cls-corner-add"
                                                                            title="在下面加一个参数" onClick={() => addParamBelow(row.key, index)}>＋</button>
                                                                        <input value={param.name}
                                                                            onChange={event => patchParam(row.key, param.key, { name: event.target.value })} />
                                                                    </span>
                                                                </td>
                                                                <td className="cls-cell-param-type">
                                                                    <span className="cls-param-type">
                                                                        <SuggestionCombo value={param.type} suggestions={typeOptions}
                                                                            onChange={value => patchParam(row.key, param.key, { type: value })} />
                                                                        <button type="button" className="cls-corner-btn cls-corner-del"
                                                                            title="删掉这个参数" onClick={() => removeParam(row.key, param.key)}>×</button>
                                                                    </span>
                                                                </td>
                                                            </>
                                                            : <td colSpan={2} className="cls-grid-empty">
                                                                <button type="button" className="cls-add-param" onClick={() => addParam(row.key)}>＋ 参数</button>
                                                            </td>}
                                                        {index === 0 &&
                                                            <td rowSpan={span} className="cls-grid-act">
                                                                <button type="button" className="cls-member-del" title="删掉这个方法"
                                                                    onClick={() => { setProblem(null); setMethods(list => list.filter(one => one.key !== row.key)); }}>×</button>
                                                            </td>}
                                                    </tr>
                                                ))}
                                            </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>}
                    </div>}
                </div>

                {problem && <p className="dialog-error">{problem}</p>}
                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onCancel}>取消</button>
                    <button type="button" className="btn btn-primary" onClick={submit}>确定</button>
                </div>
            </div>
        </div>
    );
}
