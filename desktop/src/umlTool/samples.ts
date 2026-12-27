/* 各图种的样式参考图规格：样式页拿它们当场渲染看效果 */
import type { DiagramSpec } from './validation/validation.ts';

const REFERENCE_CLASS_SPEC = {
    kind: 'class' as const,
    title: '图形编辑系统 UML 类图',
    classes: [
        {
            name: 'Shape', attributes: [{ visibility: 'protected' as const, name: 'id', type: 'String' }, { visibility: 'protected' as const, name: 'color', type: 'String' }],
            methods: [{ visibility: 'public' as const, name: 'draw', params: [{ paramName: 'Renderer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'getBounds', params: [], returnType: 'Rectangle' }]
        },
        {
            name: 'Circle', attributes: [{ visibility: 'private' as const, name: 'radius', type: 'double' }],
            methods: [{ visibility: 'public' as const, name: 'draw', params: [{ paramName: 'Renderer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'getBounds', params: [], returnType: 'Rectangle' }]
        },
        {
            name: 'Rectangle', attributes: [{ visibility: 'private' as const, name: 'width', type: 'double' }, { visibility: 'private' as const, name: 'height', type: 'double' }],
            methods: [{ visibility: 'public' as const, name: 'draw', params: [{ paramName: 'Renderer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'getBounds', params: [], returnType: 'Rectangle' }]
        },
        {
            name: 'Polygon', attributes: [{ visibility: 'private' as const, name: 'points', type: 'List' }],
            methods: [{ visibility: 'public' as const, name: 'draw', params: [{ paramName: 'Renderer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'addPoint', params: [{ paramName: 'Point' }], returnType: 'void' }]
        },
        {
            name: 'Drawable', type: 'interface' as const,
            methods: [{ visibility: 'public' as const, name: 'draw', params: [{ paramName: 'Renderer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'getBounds', params: [], returnType: 'Rectangle' }]
        },
        { name: 'Renderer', type: 'interface' as const, methods: [{ visibility: 'public' as const, name: 'render', params: [{ paramName: 'Shape' }], returnType: 'void' }] },
        {
            name: 'Canvas', attributes: [{ visibility: 'private' as const, name: 'name', type: 'String' }, { visibility: 'private' as const, name: 'layers', type: 'List' }],
            methods: [{ visibility: 'public' as const, name: 'addLayer', params: [{ paramName: 'Layer' }], returnType: 'void' }, { visibility: 'public' as const, name: 'renderAll', params: [{ paramName: 'Renderer' }], returnType: 'void' }]
        },
        {
            name: 'Layer', attributes: [{ visibility: 'private' as const, name: 'zIndex', type: 'int' }, { visibility: 'private' as const, name: 'visible', type: 'boolean' }],
            methods: [{ visibility: 'public' as const, name: 'addShape', params: [{ paramName: 'Shape' }], returnType: 'void' }, { visibility: 'public' as const, name: 'removeShape', params: [{ paramName: 'Shape' }], returnType: 'void' }]
        },
        {
            name: 'Tool', attributes: [{ visibility: 'protected' as const, name: 'active', type: 'boolean' }],
            methods: [{ visibility: 'public' as const, name: 'activate', params: [], returnType: 'void' }, { visibility: 'public' as const, name: 'handleClick', params: [{ paramName: 'Point' }], returnType: 'void' }]
        },
        {
            name: 'PenTool', attributes: [{ visibility: 'private' as const, name: 'pen', type: 'Pen' }],
            methods: [{ visibility: 'public' as const, name: 'handleClick', params: [{ paramName: 'Point' }], returnType: 'void' }]
        },
        {
            name: 'SelectTool', attributes: [{ visibility: 'private' as const, name: 'selected', type: 'Shape' }],
            methods: [{ visibility: 'public' as const, name: 'handleClick', params: [{ paramName: 'Point' }], returnType: 'void' }]
        },
        {
            name: 'Pen', attributes: [{ visibility: 'private' as const, name: 'color', type: 'String' }, { visibility: 'private' as const, name: 'width', type: 'int' }],
            methods: [{ visibility: 'public' as const, name: 'write', params: [{ paramName: 'Point' }], returnType: 'void' }]
        },
        {
            name: 'Point', attributes: [{ visibility: 'private' as const, name: 'x', type: 'int' }, { visibility: 'private' as const, name: 'y', type: 'int' }],
            methods: [{ visibility: 'public' as const, name: 'translate', params: [{ paramName: 'int' }, { paramName: 'int' }], returnType: 'Point' }]
        },
        {
            name: 'Document', attributes: [{ visibility: 'private' as const, name: 'title', type: 'String' }, { visibility: 'private' as const, name: 'modified', type: 'boolean' }],
            methods: [{ visibility: 'public' as const, name: 'save', params: [], returnType: 'void' }, { visibility: 'public' as const, name: 'addCanvas', params: [{ paramName: 'Canvas' }], returnType: 'void' }]
        },
        {
            name: 'Command', type: 'interface' as const,
            methods: [{ visibility: 'public' as const, name: 'execute', params: [], returnType: 'void' }, { visibility: 'public' as const, name: 'undo', params: [], returnType: 'void' }]
        },
        {
            name: 'AddShapeCommand', attributes: [{ visibility: 'private' as const, name: 'layer', type: 'Layer' }, { visibility: 'private' as const, name: 'shape', type: 'Shape' }],
            methods: [{ visibility: 'public' as const, name: 'execute', params: [], returnType: 'void' }, { visibility: 'public' as const, name: 'undo', params: [], returnType: 'void' }]
        },
    ].map(one => ({ ...one, id: one.name })),
    relations: [
        { from: 'Circle', to: 'Shape', kind: 'generalize' as const },
        { from: 'Rectangle', to: 'Shape', kind: 'generalize' as const },
        { from: 'Polygon', to: 'Shape', kind: 'generalize' as const },
        { from: 'Shape', to: 'Drawable', kind: 'implement' as const },
        { from: 'Polygon', to: 'Point', kind: 'aggregate' as const, fromMult: '1', toMult: '*' },
        { from: 'Canvas', to: 'Layer', kind: 'compose' as const, fromMult: '1', toMult: '*' },
        { from: 'Layer', to: 'Shape', kind: 'aggregate' as const, fromMult: '1', toMult: '*' },
        { from: 'Canvas', to: 'Renderer', kind: 'implement' as const },
        { from: 'PenTool', to: 'Tool', kind: 'generalize' as const },
        { from: 'SelectTool', to: 'Tool', kind: 'generalize' as const },
        { from: 'PenTool', to: 'Pen', kind: 'compose' as const, fromMult: '1', toMult: '1' },
        { from: 'SelectTool', to: 'Shape', kind: 'assoc' as const, fromMult: '1', toMult: '0..1' },
        { from: 'Tool', to: 'Canvas', kind: 'assoc' as const, fromMult: '*', toMult: '1' },
        { from: 'Pen', to: 'Point', kind: 'depend' as const },
        { from: 'Document', to: 'Canvas', kind: 'compose' as const, fromMult: '1', toMult: '*' },
        { from: 'AddShapeCommand', to: 'Command', kind: 'implement' as const },
        { from: 'AddShapeCommand', to: 'Layer', kind: 'assoc' as const, fromMult: '1', toMult: '1' },
        { from: 'Document', to: 'AddShapeCommand', kind: 'aggregate' as const, fromMult: '1', toMult: '*' },
    ],
};

const REFERENCE_USECASE_SPEC = {
    kind: 'usecase' as const,
    title: '示例系统用例图',
    actors: ['用户', '管理员', '外部系统', '时间'],
    useCases: ['查询商品', '管理订单', '管理用户', '支付订单', '发送通知', '验证身份', '生成报表'],
    relations: [
        { from: '用户', to: '查询商品', kind: 'assoc' as const },
        { from: '用户', to: '管理订单', kind: 'assoc' as const },
        { from: '管理员', to: '管理用户', kind: 'assoc' as const },
        { from: '管理员', to: '生成报表', kind: 'assoc' as const },
        { from: '外部系统', to: '支付订单', kind: 'assoc' as const },
        { from: '时间', to: '发送通知', kind: 'assoc' as const },
        { from: '支付订单', to: '验证身份', kind: 'include' as const },
        { from: '管理订单', to: '验证身份', kind: 'include' as const },
        { from: '支付订单', to: '发送通知', kind: 'extend' as const },
        { from: '管理员', to: '用户', kind: 'generalize' as const },
    ],
};

/** 顺序图参考：人 + 边界/控制/实体 各一位、嵌套片段、返回消息（顶层字段是 steps，片段与消息混排） */
const REFERENCE_SEQUENCE_SPEC: DiagramSpec = {
    kind: 'sequence',
    title: '顺序图样式参考',
    participants: [
        { kind: 'actor', label: '用户', id: 'P1' },
        { kind: 'boundary', label: '前端', id: 'P2' },
        { kind: 'control', label: '订单服务', id: 'P3' },
        { kind: 'entity', label: '数据库', id: 'P4' }
    ],
    steps: [
        { from: 'P1', to: 'P2', kind: 'sync', text: '提交订单' },
        { from: 'P2', to: 'P3', kind: 'sync', text: '创建订单' },
        { from: 'P3', to: 'P4', kind: 'async', text: '写入记录' },
        { from: 'P4', to: 'P3', kind: 'return', text: '成功' },
        { from: 'P3', to: 'P2', kind: 'return', text: '订单号' },
        { from: 'P2', to: 'P1', kind: 'return', text: '下单成功' },
        {
            operator: 'loop',
            label: '每页一条',
            steps: [
                { from: 'P3', to: 'P4', kind: 'sync', text: '补写流水' },
                { from: 'P4', to: 'P3', kind: 'return', text: 'ok' }
            ]
        }
    ]
};

/** ER 图参考：学生-课程（2026-10-19 Claude Code 经 MCP 画的那张）——两边挂属性的实体、
    带属性的菱形、N:M 端标，一桌全齐 */
const REFERENCE_ER_SPEC = {
    kind: 'er' as const,
    title: '学生-课程 E-R 图',
    entities: [
        { id: 'E1', label: '学生', attributes: ['学号', '姓名', '性别', '出生日期', '所属院系'] },
        { id: 'E2', label: '课程', attributes: ['课程号', '课程名', '学分', '开课学院'] },
    ],
    relations: [
        { label: '选修', entities: ['E1', 'E2'], cardinality: 'N:M' as const, attributes: ['成绩'] },
    ],
};

/** 流程图参考：请假审批，含分支、回边和终点。 */
const REFERENCE_FLOW_SPEC: DiagramSpec = {
    kind: 'flow' as const,
    title: '请假流程',
    nodes: [
        { id: 'start', kind: 'start', text: '' },
        { id: 'fill', kind: 'io' as const, text: '填写请假单' },
        { id: 'check', kind: 'decision' as const, text: '主管审批通过？' },
        { id: 'pass', kind: 'process' as const, text: '人事备案' },
        { id: 'back', kind: 'process' as const, text: '退回修改' },
        { id: '#end', kind: 'final', text: '' },
    ],
    edges: [
        { from: 'start', to: 'fill' },
        { from: 'fill', to: 'check' },
        { from: 'check', to: 'pass', label: '是' },
        { from: 'check', to: 'back', label: '否' },
        { from: 'back', to: 'fill' },
        { from: 'pass', to: '#end' },
    ],
};

/** 活动图参考：交错复杂流程（2026-11-01 导出的 .xiao）——三条泳道来回交错的并发分叉/合并、
    带字的判断分支、一条回边、两颗终点，条子与菱形的两套摆法一桌全齐。
    起止点不报泳道（用户定的：终点跟连进来的那颗走，见 activityLayout/model 的 laneOfNode） */
const REFERENCE_ACTIVITY_SPEC = {
    kind: 'activity' as const,
    title: '交错复杂流程',
    lanes: [
        { id: 'l1', name: '甲组' },
        { id: 'l2', name: '乙组' },
        { id: 'l3', name: '丙组' },
    ],
    nodes: [
        { id: 'n1', kind: 'initial' as const },
        { id: 'n2', kind: 'action' as const, text: '甲组受理', lane: 'l1' },
        { id: 'n3', kind: 'fork' as const, lane: 'l2' },
        { id: 'n4', kind: 'action' as const, text: '乙组预处理', lane: 'l2' },
        { id: 'n5', kind: 'action' as const, text: '丙组预审', lane: 'l3' },
        { id: 'n19', kind: 'fork' as const, lane: 'l3' },
        { id: 'n6', kind: 'fork' as const, lane: 'l3' },
        { id: 'n7', kind: 'action' as const, text: '丙组复核', lane: 'l3' },
        { id: 'n8', kind: 'action' as const, text: '乙组补录', lane: 'l2' },
        { id: 'n20', kind: 'fork' as const, lane: 'l2' },
        { id: 'n9', kind: 'decision' as const, lane: 'l2' },
        { id: 'n10', kind: 'action' as const, text: '乙组退回', lane: 'l2' },
        { id: 'n11', kind: 'action' as const, text: '甲组终审', lane: 'l1' },
        { id: 'n12', kind: 'decision' as const, lane: 'l1' },
        { id: 'n13', kind: 'action' as const, text: '甲组修正', lane: 'l1' },
        { id: 'n14', kind: 'fork' as const, lane: 'l3' },
        { id: 'n15', kind: 'action' as const, text: '丙组归档', lane: 'l3' },
        { id: 'n16', kind: 'action' as const, text: '乙组销单', lane: 'l2' },
        { id: 'n17', kind: 'fork' as const, lane: 'l1' },
        { id: 'n18', kind: 'action' as const, text: '甲组关闭', lane: 'l1' },
    ],
    edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n3', to: 'n4' },
        { from: 'n3', to: 'n5' },
        { from: 'n4', to: 'n19' },
        { from: 'n5', to: 'n19' },
        { from: 'n19', to: 'n6' },
        { from: 'n6', to: 'n7' },
        { from: 'n6', to: 'n8' },
        { from: 'n7', to: 'n20' },
        { from: 'n8', to: 'n20' },
        { from: 'n20', to: 'n9' },
        { from: 'n9', to: 'n10', label: '不合规' },
        { from: 'n9', to: 'n11', label: '合规' },
        { from: 'n11', to: 'n12' },
        { from: 'n12', to: 'n13', label: '需修正' },
        { from: 'n12', to: 'n14', label: '通过' },
        { from: 'n13', to: 'n11' },
        { from: 'n14', to: 'n15' },
        { from: 'n14', to: 'n16' },
        { from: 'n15', to: 'n17' },
        { from: 'n16', to: 'n17' },
        { from: 'n17', to: 'n18' },
    ],
};

/**
 * @param kind 图种
 * @returns 该图种的样式参考源（第一层带 kind）；不认识给 undefined
 */
export function referenceInputOf(kind: string): DiagramSpec | undefined {
    if (kind === 'class') return REFERENCE_CLASS_SPEC;
    if (kind === 'sequence') return REFERENCE_SEQUENCE_SPEC;
    if (kind === 'usecase') return REFERENCE_USECASE_SPEC;
    if (kind === 'er') return REFERENCE_ER_SPEC;
    if (kind === 'flow') return REFERENCE_FLOW_SPEC;
    if (kind === 'activity') return REFERENCE_ACTIVITY_SPEC;
    return undefined;
}
