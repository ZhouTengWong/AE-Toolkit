import { ToolkitError } from './errors.js';
export class ProjectSession {
    bridge;
    observed;
    constructor(bridge) {
        this.bridge = bridge;
    }
    get target() { return this.observed && { ...this.observed }; }
    /** On the first status call only, get the context from a capable, idle
     * connection. Never start headless AE or wait on a blocked modal dialog. */
    async observeFirst() {
        const info = this.bridge.getInfo();
        if (this.observed || this.bridge.getTransport() === 'headless' || !info.connected
            || !info.capabilities.includes('projectContext'))
            return;
        await this.bridge.execute('project.info', {}, 1200, {
            onProjectContext: (ctx) => { this.observed ??= ctx; },
        });
    }
    begin(expected) {
        let target = expected ?? this.target;
        const bridge = this.bridge;
        return async (operation, args, opts = {}) => {
            const live = bridge.getTransport() !== 'headless';
            const observe = (ctx) => {
                // Explicit read-back can follow the artist to a different project.
                // Updating one session never changes a second session's binding.
                if (!target || opts.rebind || opts.guard) {
                    target = ctx;
                    this.observed = ctx;
                }
            };
            const needsBinding = live && opts.guard && !(operation === 'project.info' && !target);
            if (live && (needsBinding || opts.requiredCapability)) {
                if (!bridge.getInfo().connected)
                    await bridge.waitForLive(opts.timeoutMs, opts.signal);
                if (opts.requiredCapability) {
                    bridge.requireCapability(opts.requiredCapability);
                    if (needsBinding && !bridge.getInfo().capabilities.includes('projectContext')) {
                        throw new ToolkitError('PROJECT_CONTEXT_UNAVAILABLE', '当前 AE 扩展无法验证工程实例，请更新扩展。', { executed: false });
                    }
                }
            }
            const requiresToken = needsBinding && bridge.getInfo().capabilities.includes('projectContext');
            if (needsBinding && !target) {
                // The first edit may arrive without ae_status. Resolve it once, silently.
                if (bridge.getInfo().connected) {
                    await bridge.execute('project.info', {}, opts.timeoutMs, { onProjectContext: observe, signal: opts.signal });
                }
            }
            else if (needsBinding && target && !target.token && bridge.getInfo().connected) {
                // Old panel: best effort path comparison. v0.2.4 compares again in
                // the JSX dispatch itself, including an unsaved project instance ID.
                const before = target;
                let current;
                await bridge.execute('project.info', {}, opts.timeoutMs, {
                    signal: opts.signal,
                    onProjectContext: (ctx) => {
                        current = ctx;
                        if (ctx.path === before.path)
                            target = ctx;
                    },
                });
                if (!current || current.path !== before.path) {
                    throw new ToolkitError('PROJECT_CHANGED', '当前工程已切换，请重新读取 project.info 并定位目标。', {
                        expectedPath: before.path, currentPath: current?.path ?? null, executed: false,
                    });
                }
            }
            if (requiresToken && !target?.token) {
                throw new ToolkitError('PROJECT_CONTEXT_UNAVAILABLE', '未收到工程实例标识，请重新读取 project.info。', { executed: false });
            }
            if (opts.signal?.aborted)
                throw new ToolkitError('SESSION_CANCELLED', '调用已取消，剩余操作未下发。');
            return bridge.execute(operation, args, opts.timeoutMs, {
                idempotencyKey: opts.key,
                expectedProject: live && opts.guard ? target : undefined,
                onProjectContext: observe,
                requiredCapability: opts.requiredCapability,
                signal: opts.signal,
            });
        };
    }
}
//# sourceMappingURL=project-session.js.map