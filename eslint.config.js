import tseslint from 'typescript-eslint';
import { ESLintUtils } from '@typescript-eslint/utils';
import ts from 'typescript';

const booleanReturnNaming = ESLintUtils.RuleCreator(() => '')({
    name: 'boolean-return-naming',
    meta: {
        type: 'suggestion',
        docs: { description: '返回 boolean 的函数必须以 is,has,will,should,can 开头', requiresTypeChecking: true },
        messages: { missing: '返回 boolean 的函数必须以 is,has,will,should,can 开头，当前: "{{name}}"' },
        schema: [],
    },
    defaultOptions: [],
    create(context) {
        const { program: { getTypeChecker }, esTreeNodeToTSNodeMap: map } = ESLintUtils.getParserServices(context);
        const checker = getTypeChecker();

        function check(node, nameNode) {
            if (!nameNode || nameNode.type !== 'Identifier') return;
            const name = nameNode.name;
            if (/^(?:is|has|will|should|can)[A-Z]/.test(name)) return;

            const sigs = checker.getTypeAtLocation(map.get(node)).getCallSignatures();
            for (const sig of sigs) {
                if (checker.typeToString(checker.getReturnTypeOfSignature(sig)) === 'boolean') {
                    return context.report({ node: nameNode, messageId: 'missing', data: { name } });
                }
            }
        }

        return {
            FunctionDeclaration(node) { if (node.id) check(node, node.id); },
            VariableDeclarator(node) {
                if (node.init && (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression'))
                    check(node.init, node.id);
            },
            MethodDefinition(node) { if (node.key.type === 'Identifier') check(node.value, node.key); },
            Property(node) { if (node.method && node.key.type === 'Identifier') check(node.value, node.key); },
        };
    },
});

const noFunctionConstructor = ESLintUtils.RuleCreator(() => '')({
    name: 'no-function-constructor',
    meta: {
        type: 'problem',
        docs: { description: '禁用 function 老式构造函数，改用 class', requiresTypeChecking: true },
        messages: { noFunctionConstructor: '禁止用 function 作为构造函数（老式写法），请改用 class' },
        schema: [],
    },
    defaultOptions: [],
    create(context) {
        const { program: { getTypeChecker }, esTreeNodeToTSNodeMap: map } = ESLintUtils.getParserServices(context);
        const checker = getTypeChecker();

        function declKind(symbol) {
            for (const d of symbol?.declarations ?? []) {
                if (ts.isClassDeclaration(d) || ts.isClassExpression(d)) return 'class';
                if (ts.isFunctionDeclaration(d) || ts.isFunctionExpression(d)) return 'function';
                if (ts.isVariableDeclaration(d) && d.initializer) {
                    if (ts.isClassExpression(d.initializer)) return 'class';
                    if (ts.isFunctionExpression(d.initializer)) return 'function';
                }
            }
            return 'other';
        }

        return {
            NewExpression(node) {
                if (node.callee.type !== 'Identifier') return;
                const symbol = checker.getSymbolAtLocation(map.get(node.callee));
                if (!symbol) return;
                if (declKind(symbol) === 'function') context.report({ node, messageId: 'noFunctionConstructor' });
            },
        };
    },
});

const noAddProperties = ESLintUtils.RuleCreator(() => '')({
    name: 'no-add-properties',
    meta: {
        type: 'suggestion',
        docs: { description: '禁止向对象/class 实例中途追加未声明的属性', requiresTypeChecking: true },
        messages: { noAdd: '禁止向 {{name}} 追加属性 "{{prop}}"（影响性能），请在对象字面量/class 中声明' },
        schema: [],
    },
    defaultOptions: [],
    create(context) {
        const { program: { getTypeChecker }, esTreeNodeToTSNodeMap: map } = ESLintUtils.getParserServices(context);
        const checker = getTypeChecker();

        return {
            AssignmentExpression(node) {
                if (node.operator !== '=') return;
                const { left } = node;
                if (left.type !== 'MemberExpression' || left.computed) return;
                const prop = left.property;
                if (prop.type !== 'Identifier') return;

                const objType = checker.getTypeAtLocation(map.get(left.object));
                if (!objType || (objType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Primitive))) return;
                if (checker.getIndexInfosOfType(objType)?.length) return;
                if (checker.getTypeOfPropertyOfType(objType, prop.name) !== undefined) return;

                context.report({ node: left, messageId: 'noAdd', data: { name: checker.typeToString(objType), prop: prop.name } });
            },
        };
    },
});

const MUTATING_METHODS = new Set([
    'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'copyWithin', 'fill',
    'set', 'add', 'delete', 'clear', 'assign', 'append', 'remove', 'insert', 'update',
    'write', 'put', 'emit', 'destroy', 'reset', 'close',
]);

const noModuleLoadSideEffects = ESLintUtils.RuleCreator(() => '')({
    name: 'no-module-load-side-effects',
    meta: {
        type: 'problem',
        docs: { description: '禁止模块求值期依赖/修改外部可变状态（ESM 加载顺序错误的总根源）' },
        messages: {
            topLevelEnv: '模块求值期读取 process.env.{{key}}：env 注入晚于本模块求值时读到 undefined，请改为惰性读取（放入函数内再访问）',
            topLevelMutate: '模块求值期修改导入绑定 {{name}} 的状态：与兄弟模块的加载顺序耦合，请改为运行时显式调用（放入函数/类方法）',
        },
        schema: [{ type: 'object', properties: { allowEnv: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }],
    },
    defaultOptions: [{ allowEnv: [] }],
    create(context, [options]) {
        const allowEnv = new Set(options.allowEnv ?? []);

        /** 求值期判定：沿 scope 链找最近的 function/module，module 即顶层 */
        function isTopLevel(node) {
            let scope = context.sourceCode.getScope(node);
            while (scope && scope.type !== 'function' && scope.type !== 'module') scope = scope.upper;
            return !!scope && scope.type === 'module';
        }

        /** 解析 Identifier 是否为导入绑定（跳过 import type） */
        function importedName(name, node) {
            const variable = context.sourceCode.scopeManager.getDeclaredVariables(node).find(v => v.name === name)
                ?? resolveVariable(name, context.sourceCode.getScope(node));
            if (!variable || variable.defs.length !== 1) return null;
            const def = variable.defs[0];
            if (def.type !== 'ImportBinding') return null;
            if (def.parent.importKind === 'type') return null;
            return def.name.name;
        }

        function resolveVariable(name, scope) {
            for (let s = scope; s; s = s.upper) {
                const v = s.set.get(name);
                if (v) return v;
            }
            return null;
        }

        /** 成员链分析：返回最底层对象 Identifier 与最外层属性名（支持 client.messages.push 这类嵌套） */
        function memberChain(node) {
            let base = null, lastProp = null, first = true;
            let cur = node;
            while (cur.type === 'MemberExpression') {
                if (first && cur.property.type === 'Identifier') lastProp = cur.property.name;
                first = false;
                if (cur.object.type === 'Identifier') { base = cur.object; break; }
                cur = cur.object;
            }
            return { base, lastProp };
        }

        return {
            /* ① 求值期读取 process.env.X */
            MemberExpression(node) {
                const obj = node.object;
                if (obj.type !== 'MemberExpression') return;
                if (obj.object.type !== 'Identifier' || obj.object.name !== 'process') return;
                if (obj.property.type !== 'Identifier' || obj.property.name !== 'env') return;
                const key = node.computed
                    ? (node.property.type === 'Literal' ? String(node.property.value) : undefined)
                    : (node.property.type === 'Identifier' ? node.property.name : undefined);
                if (key === undefined || allowEnv.has(key) || !isTopLevel(node)) return;
                context.report({ node, messageId: 'topLevelEnv', data: { key } });
            },

            /* ② 求值期修改导入绑定对象的状态：赋值 / 更新 / 方法调用 */
            AssignmentExpression(node) {
                if (node.left.type !== 'MemberExpression') return;
                const { base } = memberChain(node.left);
                if (!base) return;
                const name = importedName(base.name, base);
                if (name && isTopLevel(node)) {
                    context.report({ node: node.left, messageId: 'topLevelMutate', data: { name } });
                }
            },
            UpdateExpression(node) {
                if (node.argument.type !== 'MemberExpression') return;
                const { base } = memberChain(node.argument);
                if (!base) return;
                const name = importedName(base.name, base);
                if (name && isTopLevel(node)) {
                    context.report({ node: node.argument, messageId: 'topLevelMutate', data: { name } });
                }
            },
            CallExpression(node) {
                if (node.callee.type !== 'MemberExpression') return;
                const { base, lastProp } = memberChain(node.callee);
                if (!base) return;
                /* 仅拦截修改型方法；纯函数调用（.config/.resolve 等）是模块自己的初始化，放行 */
                if (!lastProp || !MUTATING_METHODS.has(lastProp)) return;
                const name = importedName(base.name, base);
                if (name && isTopLevel(node)) {
                    context.report({ node: node.callee, messageId: 'topLevelMutate', data: { name } });
                }
            },
        };
    },
});

const TYPED_ARRAYS = new Set([
    'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array',
    'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
    'BigInt64Array', 'BigUint64Array',
]);

const noNonAtomicSharedAccess = ESLintUtils.RuleCreator(() => '')({
    name: 'no-non-atomic-shared-access',
    meta: {
        type: 'problem',
        docs: { description: 'SharedArrayBuffer 的读改写操作必须用 Atomics 原子操作' },
        messages: {
            read: 'SharedArrayBuffer 元素读取必须原子化，请改用 Atomics.load({{arr}}, {{idx}})',
            write: 'SharedArrayBuffer 元素写入必须原子化，请改用 Atomics.store({{arr}}, {{idx}}, v)',
            rmw: 'SharedArrayBuffer 元素读改写必须原子化，请改用 Atomics.add/sub/exchange/compareExchange',
        },
        schema: [],
    },
    defaultOptions: [],
    create(context) {
        const kinds = new WeakMap(); // Variable -> 'buffer' | 'array'

        function resolve(name, scope) {
            for (let s = scope; s; s = s.upper) {
                const v = s.set.get(name);
                if (v) return v;
            }
            return null;
        }

        function isSharedBufferInit(init) {
            return init?.type === 'NewExpression' &&
                init.callee.type === 'Identifier' && init.callee.name === 'SharedArrayBuffer';
        }

        return {
            VariableDeclarator(node) {
                if (node.id.type !== 'Identifier' || !node.init) return;
                const [variable] = context.sourceCode.scopeManager.getDeclaredVariables(node);
                if (!variable) return;

                if (isSharedBufferInit(node.init)) { kinds.set(variable, 'buffer'); return; }
                if (node.init.type === 'NewExpression' &&
                    node.init.callee.type === 'Identifier' && TYPED_ARRAYS.has(node.init.callee.name)) {
                    const arg = node.init.arguments[0];
                    const fromShared =
                        (arg?.type === 'Identifier' && kinds.get(resolve(arg.name, context.sourceCode.getScope(node))) === 'buffer') ||
                        isSharedBufferInit(arg);
                    if (fromShared) kinds.set(variable, 'array');
                }
            },
            MemberExpression(node) {
                if (!node.computed || node.object.type !== 'Identifier') return;
                const variable = resolve(node.object.name, context.sourceCode.getScope(node.object));
                if (kinds.get(variable) !== 'array') return;
                const { parent } = node;
                let messageId;
                if (parent.type === 'AssignmentExpression' && parent.left === node) {
                    messageId = parent.operator === '=' ? 'write' : 'rmw';
                } else if (parent.type === 'UpdateExpression') {
                    messageId = 'rmw';
                } else {
                    messageId = 'read';
                }
                context.report({ node, messageId, data: { arr: node.object.name, idx: context.sourceCode.getText(node.property) } });
            },
        };
    },
});

export default tseslint.config(
    /* desktop 是独立的前端工程：它有自己的 tsconfig 与依赖，语法（.tsx）也与本包的
       类型感知规则不是一路。要用同一套规则就得为它单独配一份，那是它自己的事—— */
    { ignores: ['eslint.config.js', 'desktop', 'dist'] },
    {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { 
        '@typescript-eslint': tseslint.plugin, 
        local: { 
            rules: { 
                'boolean-return-naming': booleanReturnNaming, 
                'no-function-constructor': noFunctionConstructor, 
                'no-add-properties': noAddProperties, 
                'no-non-atomic-shared-access': noNonAtomicSharedAccess, 
                'no-module-load-side-effects': noModuleLoadSideEffects 
            } 
        } 
    },
    rules: {
        'local/boolean-return-naming': 'error',
        'local/no-function-constructor': 'error',
        'local/no-add-properties': 'error',
        'local/no-non-atomic-shared-access': 'error',
        'local/no-module-load-side-effects': 'error',
        'no-new-func': 'error',
        'no-eval': 'error',
        'no-new-object': 'warn',
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false, checksConditionals: true, checksSpreads: true }],
        'no-with': 'error',
        'no-restricted-syntax': [
            'error',
            { selector: "UnaryExpression[operator='delete']", message: '禁止使用 delete 操作符（影响性能），若要删除属性，请将其设置为 null' },
        ],
        'no-var': 'error',
        'prefer-const': 'error',
        '@typescript-eslint/naming-convention': [
            'error',
            { selector: 'variable', modifiers: ['destructured'], format: null },
            { selector: 'variable', format: ['camelCase', 'UPPER_CASE'] },
            { selector: 'function', format: ['camelCase'] },
            { selector: 'class', format: ['PascalCase'] },
        ],
    },
});
