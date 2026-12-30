import type { CSSProperties, ReactNode } from 'react';

export type Gradient = { type: 'linear'; from: string; to: string; angle: number }
    | { type: 'radial'; from: string; to: string; radius: number };
export type Paint = {
    fill?: string | Gradient;
    stroke?: string;
    strokeWidth?: number;
    shadow?: string | false;
    dash?: readonly number[] | false;
};

let gradientId = 0;

/** 图元只持有本次绘制的覆盖值，文字与几何由布局提供。 */
export abstract class SvgShape<G> {
    protected readonly paint: Paint;
    private gradient?: string;

    constructor(readonly geometry: G, defaults: Paint = {}) {
        this.paint = { ...defaults };
    }

    style(values: Paint): this {
        Object.assign(this.paint, values);
        return this;
    }

    fill(value: string | Gradient): this;
    fill(from: string, to: string, angle?: number): this;
    fill(value: string | Gradient, to?: string, angle = 45): this {
        return this.style({ fill: typeof value === 'string' && to !== undefined
            ? { type: 'linear', from: value, to, angle } : value });
    }

    stroke(color: string, width?: number): this;
    stroke(width: number): this;
    stroke(value: string | number, width?: number): this {
        if (typeof value === 'number') return this.style({ strokeWidth: value });
        this.paint.stroke = value;
        if (width !== undefined) this.paint.strokeWidth = width;
        return this;
    }

    shadow(color: string | false = 'rgba(51,51,51,0.35)', dx = 3, dy = 3, blur = 6): this {
        return this.style({ shadow: color === false ? false : `drop-shadow(${dx}px ${dy}px ${blur}px ${color})` });
    }

    dash(pattern: readonly number[] | false = [5, 3]): this {
        return this.style({ dash: pattern });
    }

    /** 只在输出最终填充时分配资源；同一图元多处引用同一枚渐变。 */
    private gradientName() {
        return this.gradient ??= `xiao-paint-${++gradientId}`;
    }

    protected defs() {
        const g = this.paint.fill;
        if (!g || typeof g === 'string') return null;
        const stops = <><stop offset="0" stopColor={g.from}/><stop offset="1" stopColor={g.to}/></>;
        const id = this.gradientName();
        return <defs>{g.type === 'radial'
            ? <radialGradient id={id} r={g.radius}>{stops}</radialGradient>
            : <linearGradient id={id} gradientTransform={`rotate(${g.angle} .5 .5)`}>{stops}</linearGradient>}
        </defs>;
    }

    /** 限定装饰部位；保留行内原色供旧图编辑器和非浏览器 SVG 阅读器使用。 */
    protected paintProps(tokens = 'fill stroke width shadow') {
        const { fill, stroke, strokeWidth, shadow, dash } = this.paint;
        const parts = tokens.split(' ');
        const style: CSSProperties = {};
        if (parts.includes('fill') && fill !== undefined) style.fill = typeof fill === 'string' ? fill : `url(#${this.gradientName()})`;
        if (parts.includes('stroke') && stroke !== undefined) style.stroke = stroke;
        if (parts.includes('width') && strokeWidth !== undefined) style.strokeWidth = strokeWidth;
        if (parts.includes('shadow') && shadow !== undefined) style.filter = shadow || 'none';
        if (dash !== undefined && (parts.includes('dash') || parts.includes('stroke'))) style.strokeDasharray = dash ? dash.join(' ') : 'none';
        return { style, 'data-paint': tokens };
    }
}

type Body = { className?: string; label?: ReactNode; role?: string | undefined };

export class Rectangle extends SvgShape<Body & { x: number; y: number; width: number; height: number; rx?: number; ry?: number }> {
    render() {
        const { label, role, ...box } = this.geometry;
        return <>{this.defs()}<rect {...box} {...this.paintProps('fill stroke width radius shadow')} data-paint-role={role}/>{label}</>;
    }
}

export class Ellipse extends SvgShape<Body & { rx: number; ry: number; cx?: number; cy?: number }> {
    render() {
        const { label, role, ...oval } = this.geometry;
        return <>{this.defs()}<ellipse {...oval} {...this.paintProps()} data-paint-role={role}/>{label}</>;
    }
}

export class Diamond extends SvgShape<Body & { points: string }> {
    render() {
        const { label, role, ...polygon } = this.geometry;
        return <>{this.defs()}<polygon {...polygon} {...this.paintProps()} data-paint-role={role}/>{label}</>;
    }
}
