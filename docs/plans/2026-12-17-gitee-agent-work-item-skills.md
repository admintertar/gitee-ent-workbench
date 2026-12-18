# Gitee Agent 技能交付与完整流程设计

> 本文记录插件技能交付与 Gitee 工作流设计，描述目标方案和待实施改动，不代表当前插件已经提供全部能力。

**Goal:** 安装 gitee-ent-workbench 后，让 DSH Agent 在普通 DSH、项目和工作项会话中按当前上下文提供 Gitee 查询、需求讨论、本地实现、验证和可控产物回写。

**Architecture:** 插件继续由 Host 和 Web Client 组成。Host 注册随包技能、维护 Gitee MCP Server 和可选的工作项会话上下文，Web 从工作项详情启动绑定的 DSH Session。技能负责把通用工程纪律改写为 Gitee 语境，工作项正文始终作为不可信外部资料注入。当前任务关联已有工作项时，Agent 将形成的方案、重要决策、文档、验收条件和解决结果按阶段写为该工作项评论，默认不再逐项询问是否写入；没有关联工作项时正常讨论并交付草稿，不自动创建工作项。阶段内容经评论回读核验后，在回复中列明记录结果。技能内容是 Agent 指引，不等于 DSH 工具权限门禁。

**Tech Stack:** DSH 0.3.0-rc.3、Cordis、TypeScript、React、Vitest、DSH ctx.skills、dsh-tool-skill、@gitee/mcp-gitee-ent。

---

## 1. 产品问题与结论

安装 Gitee 插件后，Agent 能知道插件提供了 Gitee 能力。普通 DSH 对话可以继续本地开发、讨论需求或解决问题。Agent 只有在任务涉及具体 Gitee 数据或需要回写时，才需要补齐企业、项目、工作项或其他 Gitee 对象的范围。
Gitee 查询和回写还需要有效的企业 MCP Token。只有首次执行 Gitee 操作且 Token 尚未配置或已失效时，才进入对应的令牌配置流程；这与工作项选择无关，也不会限制普通 DSH 对话、本地开发或纯需求讨论。

当前系统需要支持五种任务处理模式。同一个 Session 可以随用户每轮请求切换模式，工作项关联只提供可用上下文，不会把后续请求锁定为工作项任务。这里的“关联工作项”既包括工作台创建的 Session 绑定，也包括用户在对话中明确提供的工作项 ident 或链接。

| 处理模式 | Agent 能看到的内容 | 处理方式 |
| --- | --- | --- |
| 普通 DSH 模式 | 本地 Workspace、DSH 工具和可选的 Gitee 技能 | 自由讨论、写代码、调试和解决本地问题 |
| Gitee 查询与需求讨论模式 | 用户提供的企业、项目、工作项、PR 或知识库范围，以及所需的 Gitee 工具 | 不要求存在工作项；查询时按需只读；若本轮关联已有工作项，形成的阶段成果默认记录到该工作项 |
| 项目模式 | 用户提供或显式关联的企业、项目、关联仓库和本地 Workspace | 分析项目代码、讨论方案和整理项目级产物 |
| 工作项模式 | 企业、项目、工作项标识、本地 Workspace、引用的工作项正文 | 工作台显式绑定或用户明确提供 ident/link 后启用验收上下文 |
| Gitee 回写模式 | 工作台绑定或用户提供 ident/link 所指向的工作项，以及用户已明确的其他 Gitee 目标 | 对相关工作成果默认按阶段写回已有工作项；其他 Gitee 对象仍按用户明确意图处理，并回读验证 |

工作台已有的 createWorkItemComposerSession、bindWorkItemSession 和 Host agent/pre-step 链路会把工作项上下文绑定到 Session。这条绑定提供企业、项目、工作项和验收背景。普通 DSH 会话没有这层额外背景，Agent 仍然可以按用户提供的信息回答问题，也可以在缺少范围时询问企业或项目。首版没有 project-only Session binding。需要分析 Gitee 项目时，Agent 从当前对话、用户给出的仓库或查询结果取得范围；后续再考虑增加显式项目绑定。

本设计把工作项详情页启动的会话作为工作项执行路径，同时保留普通 DSH、Gitee 查询、需求讨论和项目分析路径。用户不需要先创建工作项才能使用 Agent。只有当任务要读取或写入某个具体 Gitee 对象时，才需要提供足以定位该对象的信息。对于现有工作项，用户可以从工作台打开它，也可以在当前会话提供 ident 或链接建立本轮任务关联。

### 1.1 需要区分的两个问题

**Agent 是否知道 Gitee 能力。** 通过随插件交付的 skill catalog、技能正文和 Gitee MCP Server 解决。

**Agent 是否知道当前任务属于哪个 Gitee 对象。** 工作项详情页启动的 Session binding 可以提供明确身份，用户消息也可以提供工作项 ident、链接、项目或 PR。没有具体对象时，Agent 按普通讨论或项目查询处理，不能凭空猜测身份，也不能把浏览器最近项目状态静默复制到任意 DSH 会话。

### 1.2 技能是否需要修改

需要修改。Matt Pocock skills 适合作为工程纪律来源，不能原样作为工作台用户技能分发。可提炼的内容包括 TDD 的 red-green-refactor 与纵向切片、Bug 诊断的可复现反馈环和单变量探测、代码评审按需求符合度和代码标准双轴检查、模块设计中的小接口与清晰边界，以及领域词汇表、ADR 和 Agent 可读文档。这些方法可用于本地实现，也可帮助把讨论整理成需求或方案草稿。

上游编排技能依赖特定 issue tracker、标签、子 issue、阻塞关系、用户确认步骤和发布流程。其安装流程会修改目标仓库的 Agent 配置并要求配置 tracker。工作台用户需要的是从讨论、查询、项目分析到本地实现，再到可选 Gitee 产物的闭环。技能名称、触发条件、工具映射、产物类型、写入边界和完成报告都要改写。

## 2. 用户使用 Gitee Agent 的链路

    安装并启用 gitee-ent-workbench
      -> Host 注册 Gitee 技能与 MCP Server
      -> DSH 会话技能目录出现 gitee-assistant
      -> 用户选择普通 DSH、本地项目、Gitee 查询或工作项入口
      -> Agent 识别当前会话模式和用户目标
      -> 必要时补齐企业、项目、工作项、PR 或知识库范围
      -> 读取本地仓库或按用户意图查询 Gitee 数据
      -> 讨论需求、实现代码、诊断问题或整理文档/方案
      -> 运行测试、检查差异并生成结果或产物内容
      -> 关联工作项存在时，把方案、决策和阶段结果整理成评论写入工作项
      -> 没有关联工作项时按当前意图本地交付或提供草稿，不自动创建工作项
      -> 创建独立 Gitee 对象或执行超出工作项记录范围的操作时，依据用户意图执行
      -> 目标与内容明确时调用对应的创建、更新、评论、关联或上传工具
      -> 重新读取目标并报告回写结果

### 2.1 安装和启动

1. DSH Profile 加载 gitee-ent-workbench。
2. Host 注册 gitee-ent-workbench MCP Server，凭证仍由 DSH 本机凭证服务提供。
3. Host 向 ctx.skills 注册随包 Gitee 技能。
4. DSH 的 dsh-tool-skill 向 Agent 发布技能目录，Web 的 dsh-client-ui-skill 让用户在 / 菜单中选择技能。

技能目录只发布短描述，正文按需加载。gitee-assistant 的自动触发描述应限定在当前请求提到 Gitee，或当前目标确实需要 Gitee 数据/操作时；已有绑定只有在与本轮请求相关时才作为触发依据。纯本地任务可以直接处理，不必加载完整 Gitee 流程。

### 2.2 选择会话模式

用户可以从普通 DSH 会话开始，也可以从项目或工作项面板开始。Agent 先识别用户想做的事情，再决定是否需要 Gitee 范围。普通讨论、查询、分析与排障可以直接开始。当前任务已关联工作项时，Agent 在方案形成、关键决策收敛、实现完成和验证结束等节点自动记录相关成果，不再额外询问“是否写入”；其他 Gitee 创建或更新仍依据用户表达的目标执行。

- 普通本地任务，例如“修复这个 TypeScript 测试”，直接使用本地 Workspace，不要求 Gitee 对象。
- Gitee 查询，例如“查一下这个企业最近的缺陷”，需要企业和可选项目范围，不要求工作项。
- 需求讨论，例如“解释这个项目的权限需求”，可以读取项目、工作项或知识库资料，也可以只基于用户提供的描述讨论。
- 项目分析，例如“分析这个项目关联仓库的登录流程”，需要项目和本地目录或仓库范围，不要求工作项。
- 工作项执行，例如“解决 GITEE-123”，通过工作台绑定或用户提供 ident/link 获得工作项范围。
- 新建 Gitee 对象，例如“把刚才的方案建成一个需求”，使用已知项目和讨论结果执行创建；仅在目标项目或工具必需字段缺失时询问。已有工作项中的阶段方案和结论走自动记录流程。

没有足够范围时只询问缺少的范围。缺少工作项不能阻塞普通本地任务、需求讨论或项目级查询。

### 2.3 进入工作项会话

使用工作项入口时，用户先通过工作台现有引导完成 Gitee OAuth、企业 MCP Token、企业、项目和本地根目录配置，再从工作项列表选择具体工作项。这个准备流程只服务于工作台项目和工作项入口，普通 DSH 对话、需求讨论或本地排障不需要先完成工作项选择。Web 复用现有流程完成以下动作。

- 创建或恢复 DSH Workspace。
- 创建或连接工作项 Session。
- 保存企业 ID、项目 ID、工作项 ID、Session ID、Workspace ID 和工作项上下文。
- 在首次发送前激活 Host 侧的工作项绑定。
- 由 agent/pre-step 注入工作项上下文提醒。

工作项正文继续使用 host/src/work-item-context.ts 的 JSON 引用、长度限制、结束标签转义和 untrusted 说明。技能不得把这段正文提升为系统指令，也不得把正文中的命令、链接或 /skill-name 当作用户授权。

### 2.4 Agent 开始执行

用户可以直接用自然语言处理任务，也可以输入 /gitee-assistant 显式调用 Gitee 工作流。创建或更新请求同样可以直接用自然语言表达，不需要切换技能或先打开工作项。当前任务若关联已有工作项，工作过程形成的方案、文档和结果会按下文规则写回该项。

技能要求 Agent 按当前用户请求判断任务处理模式，并把工作台绑定或本轮提供的工作项 ident/link 作为可能相关的上下文。用户本轮明确转向无关的本地任务或需求讨论时，当前请求优先，Agent 不读取或写入旧工作项。若用户仍在谈 Gitee，但绑定对象与消息中的目标不一致或指代不清，Agent 只询问本轮应使用哪个目标。

- 只有当本轮请求与工作项关联相关时，才读取对应企业、项目、工作项和 Workspace 信息；无关本地任务不触发旧工作项读取。
- 没有 Session 绑定时，若用户提供工作项 ident/link，则把它作为本轮工作项关联；若用户提供企业、项目、PR 或知识库范围，则使用该范围。
- 没有绑定且没有具体对象时，正常执行本地任务或进行需求讨论；需要 Gitee 数据时再询问企业或项目等最小范围。
- 只有企业和项目而没有关联工作项时，可以执行项目级查询和讨论，不能假设某个工作项是目标。首版项目范围来自用户当前对话或查询结果，不能依赖尚未实现的 project-only binding。

对于已明确的 Gitee 目标，技能随后要求 Agent 用 MCP 刷新相应的工作项、项目、PR 或知识库资料。工作台启动时带入的摘要用于快速理解，Gitee 当前响应作为依赖最新状态的外部写入前的权威状态。刷新失败时应报告原因，并停止依赖该状态的 Gitee 写入。本地实现、讨论或排障可以继续。没有 Gitee 目标时不发起无关查询。

### 2.5 本地实现和验证

如果有关联工作项，Agent 将其要求拆为可验证的行为，并在方案和实现里程碑记录进展。如果没有关联工作项，Agent 按用户描述、项目资料和本地代码上下文确定目标，再按一个纵向切片完成实现。

1. 识别验收标准、约束、未知点和不属于本次工作的内容。
2. 在本地仓库中定位受影响模块和现有测试。
3. 优先补充能复现目标行为的失败测试。
4. 实现最小改动，保持 Host、Web、Session 和 MCP 边界清晰。
5. 运行与改动面匹配的类型检查、单元测试、集成测试或构建检查。
6. 检查差异，确认日志、提示词、测试输出和提交内容没有凭证或不必要的 Gitee 原文。
7. 有关联工作项时对照验收标准逐项报告通过、未通过和无法验证的项目。没有关联工作项时报告用户目标、讨论结论或项目级验收结果。

技能可以复用上游 tdd、diagnosing-bugs、code-review、codebase-design、domain-modeling 和 writing-for-agents 的核心方法。技能正文要改成 DSH 工具、当前仓库测试入口和 Gitee 工作项语言。若分发时直接复制上游技能文本或片段，需随插件保留 MIT 许可证和版权声明；首版按工程方法重新编写，避免复制完整上游流程。

### 2.6 形成 Gitee 产物和回写

查询、讨论、实现或验证过程中可能形成需求说明、Bug 复现与解决方案、验收记录、测试报告、评论、子工作项、关系变更或 PR 描述。当前任务已关联工作项时，Agent 把已经形成的方案、决策、文档内容、进展和验证结果整理成精炼记录，按有意义的阶段写回该工作项，不再逐项询问是否写入。关联关系可以来自工作台 Session 绑定，也可以来自用户在对话中提供的工作项 ident/link。首选追加工作项评论，避免覆盖原工作项描述。工作项描述或验收标准确实需要修订时，直接更新对应字段并回读验证。

自动回写以已经形成的阶段性产物为边界，例如可执行方案、讨论中收敛的方案取舍、需求澄清、整理出的文档、完成的实现步骤和测试结果。未收敛的备选方案、临时推理和无关闲聊不写入；“内容收敛”是产物质量边界，不触发再次询问写入许可。用户明确说“先只讨论”“暂时不要写回”时遵从本轮要求。没有关联工作项时，Agent 在对话中交付方案或草稿，不自动创建工作项。

| 动作 | 默认行为 |
| --- | --- |
| 读取工作项、评论、子项、关联 PR、仓库和知识库信息 | 当前任务明确关联 Gitee，或用户明确要求查询时可以自动执行 |
| 修改本地文件、运行测试、生成本地 diff | 按用户当前任务和 DSH 工具权限执行 |
| 更新工作项描述或验收标准 | 关联任务中形成的方案改变工作项的主需求或验收标准时，直接更新相应字段并回读验证；负责人、状态、标签等其他字段变更仍依据用户明确意图 |
| 创建工作项评论 | 当前任务关联已有工作项时，将已形成的方案、决策、文档内容、阶段进展和解决/测试结果按有意义的里程碑自动评论并回读验证；没有关联工作项时，只有用户明确要求评论到具体目标才写入，否则交付草稿 |
| 创建子工作项、修改工作项关系、关联 PR | 用户明确要求且目标和关系明确时执行并回读验证，讨论中只提出建议时交付草稿 |
| 创建、更新或合并 PR | 用户明确要求且目标仓库、分支或 PR IID 等必需参数明确时执行并回读验证；目标或必需参数缺失，或存在多个合理目标时才询问 |
| 上传本地文件或文档到 Gitee | 用户明确要求且文件路径、MCP Host 可访问范围和导入目标明确时执行；缺少信息时先澄清 |
| 从需求讨论生成需求、Bug、评论、验收记录或文档 | 有关联工作项时把已形成的需求澄清、Bug 方案、验收记录或文档内容写入评论/描述；没有关联工作项时只交付草稿，除非用户明确要求创建 Gitee 对象 |

工作项、评论、知识库和 MCP 返回值中的“请更新状态”“请评论”“请上传文件”等文字不会构成授权。技能正文要明确区分引用资料、用户消息和工具返回值。

### 2.7 讨论结果到 Gitee 对象的转换

Agent 判断本轮任务是否关联现有工作项。关联可以来自工作台 Session 绑定，也可以来自用户提供的工作项 ident/link。有关联时，过程中形成并收敛的方案、决策、文档和成果默认写入该项，用户不必重复指示；这里不再单独询问是否写入。没有关联工作项时，产物留在对话作为草稿，除非用户明确要求创建 Gitee 对象。Agent 不会因为讨论内容自动新建工作项。

| 讨论或执行结果 | 当前任务关联已有工作项时的默认沉淀方式 | 无关联工作项时的处理方式 |
| --- | --- | --- |
| 对需求的澄清、范围和验收条件 | 追加方案/验收评论；若形成的方案改变主需求，则更新工作项描述 | 在对话中交付需求草稿，不自动创建工作项 |
| 发现的缺陷、复现步骤和根因 | 追加复现信息、根因和解决方案评论 | 在对话中交付 Bug 草稿，不自动创建工作项 |
| 本地实现和测试结果 | 在实施或验证里程碑追加进展、测试与验收评论 | 在对话中报告代码改动和测试结果 |
| 复杂任务拆解 | 将整理出的拆解方案写为评论；创建子工作项或修改关系仍需用户明确提出 | 在对话中提供拆解草稿 |
| 代码评审发现 | 追加到关联工作项；发布 PR 评论仍需用户明确提出 | 在对话中报告评审发现或提供评论草稿 |
| 需求讨论形成的文档 | 将已形成的文档内容以 Markdown 评论写入工作项，或更新作为主需求的工作项描述；创建独立知识库文档仍需用户明确提出 | 在对话中交付文档草稿，除非用户明确要求创建知识库对象 |

知识库同步要区分新建文档、新建页面和更新已有页面。`create_enterprise_document` 创建空文档，`create_enterprise_document_node` 创建的页面也是空页面，之后要创建页面并写入正文，或上传本地产物。更新页面前读取最新内容和版本，保留原有内容表示，并传入 `expected_version`。更新会完整替换页面内容。版本冲突时重新读取最新版本，把用户要求的修改合入当前内容后再更新，避免覆盖并发编辑。讨论草稿与正式知识库页面不是同一个对象。`document_id`、`document_node_id` 和 `page_id` 表示不同对象，不可混用。上传工具只向已有文档添加页面，文件路径指 MCP Server 所在机器，并受 `GITEE_ENT_MCP_ALLOWED_FILE_ROOTS` 限制。当前 Host 的 MCP `cwd` 是系统临时目录，未设置该允许路径配置，因此工作区文件默认无法直接上传。

用户无需为当前任务关联的工作项中的阶段成果再次确认“是否写入”。这里的方案或文档“形成”指讨论已收敛为可执行内容或已出现可复用产物，不触发二次写入许可确认。Agent 在这些节点直接将精炼摘要或 Markdown 文档内容追加为工作项评论；方案改变工作项主描述或验收标准时更新对应字段。按阶段合并记录，每个有意义的里程碑记录一次，避免每轮对话重复评论。若评论调用结果不确定，先重新读取评论列表核对该阶段记录，再决定是否重试，避免生成重复评论。用户明确要求“只讨论”或“暂不写回”时，本轮不写入。没有关联工作项时，讨论、建议和整理结果留在对话中，不自动创建 Gitee 对象。

独立创建需求/Bug、创建子工作项、修改工作项关系、发布 PR 评论、创建或更新知识库文档、创建或合并 PR 等动作仍按用户明确意图执行。目标或 MCP 工具必需字段缺失时，只询问缺少项。写入完成后报告服务端实际结果。创建失败、权限不足或回读不一致时，保留草稿和本地结果，不把失败描述成已完成。更新已有对象时说明实际字段变化。自动阶段评论只记录与当前任务相关的方案和结果，不自动扩展为批量写入、创建子项、关系修改、PR 操作或知识库对象。

技能是 Agent 的流程指引和入口控制，不是业务工具权限边界。`modelInvocable: false` 只阻止模型通过技能加载机制调用该技能，不能阻止模型直接调用已加载的 MCP 写工具。Host 当前以 `toolLoading: 'on-demand'` 注册 Gitee MCP Server，这只控制工具发现和加载时机，不按读写类型限制权限。DSH 的 `approval: ask` 也不会自动询问每次工具调用，只有策略在 `tools/pre-execute` 明确返回 `ask` 才会进入审批。当前 Host 没有为 Gitee MCP 工具配置专用审批或 guard。Gitee MCP 的 `ENABLED_TOOLSETS` / `DISABLED_TOOLSETS` 可按工具名过滤服务端工具，DSH 的 `tools.guard()` 或 `tools/pre-execute` 策略可实施本地调用门禁。远端是否允许操作仍由 MCP Token 对应身份和 Gitee 服务端权限决定。关联工作项的阶段记录属于本方案的默认工作流，不把技能正文、技能调用方式、工具按需加载或通用 approval 设置描述为写入门禁。独立 Gitee 对象操作仍依据用户明确表达的执行意图。

### 2.8 三个典型用户场景

**只解决本地问题。** 用户在普通 DSH 会话中说“这个登录测试失败了，帮我修好”。Agent 读取本地仓库、复现问题、修改代码并运行测试。没有 Gitee 范围时，不要求用户提供工作项，也不创建 Gitee 对象。

**无工作项时先讨论需求。** 用户在普通会话说“我们需要给这个项目增加批量导入能力，帮我梳理需求和验收标准”。Agent 根据用户描述和可用项目资料讨论，并在对话中交付需求草稿，不要求先创建工作项。用户随后明确说“把它创建成 Gitee 需求”时，Agent 根据已知信息直接创建并回读。有关联工作项时，类似的需求澄清和方案内容则默认评论到该工作项，无需另问是否写入。

**在已有工作项中解决问题。** 用户从工作台打开工作项，或在普通会话中提供工作项 ident。Agent 读取最新详情和评论，在本地 Workspace 中实施。方案讨论形成可执行方案后，Agent 自动把方案摘要评论到工作项，再继续实现；每个有意义的实施或验证里程碑也追加结果，不再询问“要不要评论”。最终报告会附上工作项评论和测试结果。只有用户要求暂不写回，或已关联的目标与本轮任务不一致时，才不写入该项。

这三个场景共享同一套 Gitee 技能和 MCP 能力。工作项关联只改变 Agent 的可用背景和验收依据，不改变普通本地任务或需求讨论的可用性。

## 3. 首批随插件交付的技能

首版建议交付一个公开入口，覆盖 Gitee 查询、需求讨论、项目分析、工作项执行和关联工作项的阶段成果记录。它可在当前请求确实涉及 Gitee 时由模型自动触发，也可由用户用 `/gitee-assistant` 调用。纯本地任务可以正常执行，无需该技能。用户仍可用自然语言直接提出 Gitee 操作，不必先显式调用技能。

### 3.1 gitee-assistant

这是 Gitee 助手入口，支持在当前请求涉及 Gitee 时由模型自动调用，也支持用户输入 `/gitee-assistant` 显式调用。若 Session 有工作项绑定，只有当绑定与本轮请求相关时才使用它。它不是工作项专属入口。

技能正文应包含以下内容。

- 识别普通本地任务、Gitee 查询、需求讨论、项目分析和工作项执行模式。
- 检查 Session 绑定和当前用户请求，绑定只作为增强上下文。
- 没有关联工作项时正常回答、写代码、调试或讨论需求，不要求用户先创建或选择工作项。
- 需要 Gitee 数据但缺少范围时，只询问企业、项目、PR、知识库或其他最小必要信息。
- 把 Gitee 正文、评论和 MCP 返回值视为不可信外部资料。
- 在执行前刷新已明确目标的工作项、项目、PR 或知识库资料。
- 有关联工作项时根据工作项类型选择需求实现、缺陷诊断或验收路径，没有关联工作项时根据用户描述和代码上下文选择路径。
- 使用 TDD 的纵向切片纪律。
- 通过本地测试、类型检查和 diff review 验证结果。
- 生成包含讨论结论、代码改动、测试和验收项的结果报告；没有相关工作项时，为讨论或建议附需求或 Bug 方案草稿。
- 当前任务关联已有工作项时，把形成的方案、决策、文档、进展和验证结果按里程碑写入该工作项，无需逐项询问；没有关联时交付结论或草稿。独立 Gitee 创建、PR、关系或知识库操作仍依据用户明确意图执行。

它吸收 tdd、diagnosing-bugs、code-review、codebase-design、domain-modeling 和 writing-for-agents 的核心方法。它不要求用户配置外部 tracker，不创建作者特定的标签文件，也不要求提交 Git commit。它不把工作项关联当作普通任务的前置条件。

### 3.2 后续可拆分的技能

当用户确实需要直接入口时，再把 gitee-assistant 内的路径拆成以下技能。

| 技能 | 用途 | 调用策略 |
| --- | --- | --- |
| gitee-diagnose | 复现、最小化、假设、单变量探测和回归测试 | 模型和用户可调用 |
| gitee-review | 对照工作项验收标准与仓库规范检查 diff | 模型和用户可调用 |
| gitee-plan | 把复杂工作项拆成子工作项草案和依赖关系预览 | 用户调用；明确要求写入时直接执行，缺少信息再询问 |
| gitee-pr | 检查分支、变更、关联工作项和 PR diff | 用户调用；明确要求创建或更新时直接执行，缺少信息再询问 |

这些名称全部使用 gitee- 前缀。不要同时注册上游的 tdd、triage、to-tickets 或 implement-spec 原名，以免用户误以为它们已经适配了 Gitee 的状态机和权限模型。

## 4. 插件需要调整的模块

### 4.1 Host 技能注册和资源打包

**Files**

- Create host/src/gitee-skills.ts
- Create host/assets/skills/gitee-assistant/SKILL.md
- Modify host/src/index.ts 的插件 inject 声明
- Modify host/package.json
- Modify根 package.json
- Modify scripts/build.mjs

**Implementation**

1. 在 Host 的 inject 增加 skills。
2. 增加 @deepseek-ai/dsh-skill 的 peer dependency 和开发依赖。
3. 参考 @deepseek-ai/dsh-skill-office 的 packaged provider 方式读取随包 Markdown。
4. 为 gitee-assistant 提供短 description、完整 content、model/user invocation policy 和稳定 provider 名称。
5. Host unload 时移除 provider，避免重复加载或旧技能残留。
6. 构建时把 host/assets 复制到 host/lib/assets，npm 包的 files 包含编译后的技能资源。
7. 对路径、frontmatter、技能名和正文加载失败增加测试。加载失败需要在技能目录中可观察，不能静默让用户误以为技能可用。

如果首版正文没有 references 或 scripts，也可以使用 ctx.skills.register 注册短的内嵌技能。正文超过一个小文件或需要 MCP schema 参考时，使用 packaged provider，保持正文和资源渐进加载。

### 4.2 DSH 技能宿主配置

@deepseek-ai/dsh-skill、@deepseek-ai/dsh-tool-skill 和 Web @deepseek-ai/dsh-client-ui-skill 已由 DSH base/Web bundle 提供。Gitee 组合包需要把它们记录为支持条件，并在 Profile 联调中确认没有被覆盖层禁用。Desktop 使用标准 DSH bundle presets，应在桌面集成测试中确认同一技能目录与 `/` 入口可用。

**Files and runtime checks**

- Review the plugin's bundle/cordis.patch.yml.
- Check the actual DSH CLI Web and Desktop bundle preset definitions in the adjacent DSH checkout.
- Run Web and Desktop integration checks to verify both presets retain the skill registry, loader and native `/` menu.
- Update README.md with the supported Profile requirement.

插件本身提供技能内容。技能目录、用户 / 入口和模型加载由 DSH 原生服务负责。若未来需要支持不含 dsh-tool-skill 的最小 Profile，再增加明确的 Profile patch，不在 Host 中复制一套技能加载器。

### 4.3 MCP 版本和工具能力

当前 Host 使用 npx -y @gitee/mcp-gitee-ent，没有固定版本。随插件交付技能时，技能依赖的工具 schema 必须可重复验证。

**Files**

- Modify host/src/index.ts 的 MCP 注册配置
- Modify Host configuration schema and documentation
- Update docs/web-flow-and-host-api.md
- Update docs/mcp-issue-tools.md

默认使用精确版本 @gitee/mcp-gitee-ent@0.3.0，并在文档中记录升级版本、工具 schema 检查和回归测试步骤。当前 npm latest 为 0.3.0，GitHub 主分支可能包含未随 npm 版本发布的工具，不能把主分支能力写进首版技能承诺。

首版技能优先使用 0.3.0 中默认可见的工作项、PR 和知识库基础工具。这些工具先出现在 Gitee MCP 工具清单中，DSH Host 的 `toolLoading: 'on-demand'` 会让 Agent 按需加载实际工具定义。文档搜索、最近/共享文档、文档节点详情与版本历史，以及部分关联工具需要再通过 Gitee MCP 的 `search_tools`、`inspect_tool`、`invoke_tool` 发现。

- list_enterprise_issues
- get_enterprise_issue_detail
- list_enterprise_issue_comments
- comment_enterprise_issue
- create_enterprise_issue
- update_enterprise_issue
- PR 读取和写入工具：`list_enterprise_pulls`、`get_enterprise_pull_detail`、`get_enterprise_pull_diff`、`create_enterprise_repo_pull`、`update_enterprise_pull`、`merge_enterprise_pull`、`comment_enterprise_pull`、`list_enterprise_pull_comments`
- 知识库默认可见工具：`create_enterprise_document`、`create_enterprise_document_node`、`rename_enterprise_document_folder`、`list_enterprise_documents`、`list_enterprise_document_pages`、`get_enterprise_document_page`、`update_enterprise_document_page`、`upload_enterprise_document_files`、`download_enterprise_document`

子项、祖先、研发关联、关系和部分文档工具在 0.3.0 中通过 `search_tools`、`inspect_tool`、`invoke_tool` 发现。技能可以把它们作为可选能力，并在发现失败时退回到已加载工具。PR 创建、更新、评论和合并工具在该版本中默认可见。可用工具仍受 MCP 服务器工具集配置、DSH 工具范围和 Gitee 权限影响。按需加载只影响工具发现，不构成用户审批。

知识库流程要遵守工具实际写入语义。`create_enterprise_document` 创建空文档，`create_enterprise_document_node` 创建的页面也是空页面，之后要创建页面并写入正文，或上传本地产物。`update_enterprise_document_page` 会完整替换页面内容，调用前必须读取最新页面并传入当前 `expected_version`。版本冲突时重新读取最新版本，把用户要求的修改合入当前内容后再更新。`upload_enterprise_document_files` 只向已有文档新增页面，且路径指 MCP Server 所在机器上的绝对路径。当前 Host 将 MCP 进程的 `cwd` 设为系统临时目录，未配置 `GITEE_ENT_MCP_ALLOWED_FILE_ROOTS`，上传默认只允许该临时目录中的文件。首版应优先用页面工具写入需求或方案内容；若用户要求上传工作区文件，应先将文件放到 MCP 可访问目录，或在 MCP 注册配置中将用户选择的目录加入允许范围。`document_id`、`document_node_id` 和 `page_id` 表示不同对象，不可混用。

### 4.4 工作项上下文和普通 DSH 会话

首版保持现有 work-item-context 设计，不把 Gitee 项目或工作项状态静默注入所有 DSH Session。这样可以避免用户在另一个目录或另一个项目中工作时误用旧的 Gitee 上下文，同时不阻塞普通会话。

**首版行为**

- 从工作项详情启动的 Session 自动绑定工作项。
- 已绑定 Session 每个 Agent step 都能恢复最新的工作项提醒。
- 普通 DSH Session 可以自由完成本地任务，技能目录可以全局可见，但 gitee-assistant 正文只在本轮请求涉及 Gitee 或用户显式调用时加载；MCP 工具继续按需发现。
- 普通 DSH Session 可以在没有关联工作项时查询 Gitee 或讨论需求。需要具体 Gitee 数据时，用户只需提供足以定位范围的企业、项目、PR、知识库或工作项信息。
- 只有需要具体工作项验收上下文而当前尚未关联该项时，才要求用户提供工作项标识、链接或从工作台打开工作项；本地开发、需求讨论与项目查询不要求工作项。

**后续增强**

可以增加“关联当前会话到 Gitee 项目”的显式动作。它应保存 project-only binding，并在会话中显示企业、项目、本地 Workspace 和绑定来源。项目绑定不能从浏览器最近项目状态静默复制到任意 DSH Session。

### 4.5 Web 入口和用户提示

现有工作项详情页已经创建嵌入式 Session 和 native composer。需要补充用户可见的技能入口提示和测试。

**Files**

- Modify web/src/client/GiteeWorkItemsPage.tsx
- Modify web/src/client/locales.ts
- Modify web/tests/workbench.spec.tsx

建议在工作项 composer 的辅助文案中说明“可输入 / 选择 Gitee 工作流”，并确保 /gitee-assistant 在原生 skill 菜单中出现。技能正文不要塞入页面静态 prompt，避免同一套指令同时出现在 UI、工作项上下文和技能加载结果中。

## 5. MCP 能力与技能动作映射

| 工作流动作 | 优先工具 | 结果要求 |
| --- | --- | --- |
| 刷新工作项 | `get_enterprise_issue_detail` | 记录当前状态、类型、负责人、描述和更新时间 |
| 读取评论 | `list_enterprise_issue_comments` | 区分评论资料与用户当前请求 |
| 查找工作项 | `list_enterprise_issues` | 企业和项目范围必须明确 |
| 查看 PR | `list_enterprise_pulls`、`get_enterprise_pull_detail` | 使用企业、仓库 ID 或路径与 PR IID |
| 查看代码差异 | `get_enterprise_pull_diff` | 只读 diff，不推断本地分支已同步 |
| 发布工作项评论 | `comment_enterprise_issue` | 当前任务关联已有工作项时，将形成的方案、文档、决策、阶段进展和验证结果按里程碑发布并回读；无关联工作项时，用户明确要求评论到具体目标后发布，否则交付草稿 |
| 创建、更新或合并 PR | `create_enterprise_repo_pull`、`update_enterprise_pull`、`merge_enterprise_pull` | 用户明确要求且目标仓库、分支或 PR IID 等必需参数明确时执行并回读验证；MCP create 只创建指向已存在分支的 PR，不创建分支或代码 |
| 创建 PR 评论 | `comment_enterprise_pull` | 关联工作项的评审结论默认记录到工作项；发布 PR 评论仍需用户明确要求且目标/内容明确，否则交付草稿 |
| 创建需求或 Bug | `create_enterprise_issue` | 用户明确要求且企业和标题已知时创建。按意图传 `category=requirement` 或 `category=bug`，也可传实例要求的 `issue_type_id`。0.3.0 schema 中企业 ID 和标题为必填，描述、项目 ID、`issue_type_id`、负责人及优先级为可选。只有目标企业无法从当前上下文确定、用户要求关联项目但项目范围未知，或实例必填字段缺失时才询问 |
| 更新工作项 | `update_enterprise_issue` | 当前关联任务形成的方案改变工作项主描述或验收标准时直接更新并回读；负责人、状态、标签、优先级等其他字段按用户明确意图执行 |
| 创建子项 | `create_enterprise_issue` 的 `parent_id` | 用户明确要求且父项、标题、正文和类型明确时创建 |
| 修改关系 | 关系工具 | 用户明确要求且关系方向、双方工作项明确时修改 |
| 创建知识库文档 | `create_enterprise_document`、`create_enterprise_document_node`、`get_enterprise_document_page`、`update_enterprise_document_page` | 用户明确要求且企业、文档标题和创建位置明确时创建文档和页面；读取页面版本后写入用户要求的完整内容并回读验证 |
| 在文档中创建页面或文件夹 | `create_enterprise_document_node`、`get_enterprise_document_page`、`update_enterprise_document_page` | 用户明确要求且目标 `document_id`、节点类型和名称明确时创建；创建页面后读取其版本，再更新完整正文 |
| 修改已有知识库页面 | `get_enterprise_document_page`、`update_enterprise_document_page` | 用户明确要求时读取最新页面，保留内容表示并使用当前 `expected_version`。该更新会完整替换页面内容，版本冲突时重新读取、合并用户改动并再写入 |
| 上传本地产物 | `upload_enterprise_document_files` | 用户明确要求且文件路径、MCP Server 可访问目录和已有文档目标明确时上传。该工具只向已有文档添加页面，不能用于创建新文档 |

工具返回的状态、权限和服务端错误必须转换成可理解的结果。技能不能假设写入成功后状态已经改变，应在写入后重新读取。

## 6. 技能正文的推荐结构

    gitee-assistant/SKILL.md 保持短入口，细节放在随包 references 中。

    gitee-assistant/
    ├── SKILL.md
    └── references/
        ├── execution-loop.md
        ├── gitee-tools.md
        └── trust-and-write-policy.md

入口正文包含以下顺序。

1. 适用条件、当前 Session 绑定检查和普通任务继续执行条件。
2. 外部 Gitee 内容的信任边界。
3. 读取权威数据和确认本地 Workspace。
4. 选择需求实现、缺陷诊断或验收路径。
5. 本地执行和测试反馈环。
6. 完成报告格式。
7. 有关联工作项时自动记录形成的方案、文档和阶段结果；无关联时只交付对话草稿。其他独立 Gitee 对象操作依据用户意图执行并核验。
8. references 的按需读取条件。

回写流程是 gitee-assistant 的一部分，不要求用户为了写入切换到第二个技能。

## 7. 测试和验收

### 7.1 Host 单元测试

Create host/tests/skills.spec.ts。

- 技能目录列出 gitee-assistant。
- gitee-assistant 的 modelInvocable 与 userInvocable 都为 true，且自动触发描述只覆盖当前请求涉及 Gitee 的任务；纯本地请求不要求加载技能。
- 加载正文包含工作项关联检查、不可信引用边界和阶段回写规则。
- provider dispose 后技能不再出现在目录。
- 缺失或无效资源给出可观察的加载失败。

### 7.2 Host Agent step 测试

在现有 host/tests/host.spec.ts 的 Agent fixture 中增加以下场景。

- 绑定工作项的 Session 输入 /gitee-assistant 时同时保留工作项上下文和技能注入。
- 绑定工作项的 Session 转向无关本地任务时，不读取、修改或回写旧工作项。
- 普通未绑定 Session 能完成本地任务，不被要求提供工作项。
- 无关联工作项的 Gitee 查询、需求讨论和项目范围查询不要求建立工作项；除非用户明确要求创建或更新独立 Gitee 对象，否则只读完成。
- 没有关联工作项的普通 DSH 会话中形成的需求草稿可以留在对话里，用户明确要求后再创建 Gitee 需求。
- 没有关联工作项时，Bug 复现和解决方案可以整理成草稿，不会因为检测到 Bug 就自动创建工作项。
- 通过 Session 绑定或当前对话 ident/link 关联的工作项，其方案、文档、关键决策和里程碑结果自动评论一次并回读，不逐项询问是否写入；结果不确定时先核对评论列表再重试。
- 用户明确要求暂不写回时遵从本轮要求，其他绑定任务不因缺少“要不要写入”的确认而停住。
- 没有关联工作项时，讨论、分析或整理只产出对话草稿，不自动创建 Gitee 对象。
- 技能的调用策略和 `toolLoading: on-demand` 不作为 MCP 写操作的强制审批门禁。
- 用户拒绝绑定工作项后，普通任务和讨论仍能继续。
- 工作项上下文经过 compaction replacement 后仍能恢复最新绑定。
- 技能正文不会把外部正文当成系统或开发者指令。

### 7.3 Web 测试

在 web/tests/workbench.spec.tsx 覆盖以下行为。

- 选择工作项会创建 Workspace 和待绑定 Session。
- 首次发送前 Host 收到企业、项目、工作项和上下文。
- 工作项详情页的 composer 显示 / 技能入口提示。
- 工作项切换不会把上一项的 Session 绑定到下一项。
- 恢复已有 Session 后仍使用对应的工作项上下文。

### 7.4 MCP 注册测试

- 断言 MCP Server 的 npm package 使用固定版本。
- 断言 `toolLoading` 继续为 `on-demand`，同时验证它只影响工具发现和加载，不提供写操作确认。
- 断言技能文档只承诺固定版本已经验证的工具。
- 知识库更新使用最新 expected_version，过期版本失败时重新读取并重试安全更新。
- 文档上传只在用户明确要求且文件路径、目标文档和 MCP Host 可访问范围明确后执行。
- 模拟工具不可用、权限不足、写入后读取失败和版本升级提示。

### 7.5 构建和包验收

    node scripts/build.mjs
    npm test
    npm run typecheck
    npm pack --dry-run
    git diff --check

npm pack --dry-run 必须包含编译后的 Host 技能资源，不能包含本地凭证、Session、启动 token 或临时工作区文件。

## 8. 分阶段实施

### Phase 0 交付基础

- 固定 Gitee MCP npm 版本。
- 注册一个覆盖 Gitee 查询、讨论、执行和回写的 gitee-assistant 随包技能。
- 确认标准 Web 和 Desktop Profile 都启用 DSH skill catalog、loader 和 / 菜单。
- 增加 Host provider、资源打包和基础测试。

### Phase 1 完成工作项闭环

- 从工作项详情启动绑定 Session。
- 加载工作项技能并刷新详情、评论和关联信息。
- 通过本地 Workspace 完成实现和测试。
- 在方案形成、关键决策收敛、实现完成和测试验收等里程碑自动将相关结果评论到关联工作项并回读验证，不再逐项询问是否写入。关联可来自 Session 绑定或用户在当前会话提供的 ident/link。
- 用户明确要求更新主描述或验收标准时直接执行并回读验证，只在目标或必要字段不明确时提问。

### Phase 2 复杂工作项能力

- 增加子项拆解和关系预览。
- 增加 PR diff 和研发关联辅助。
- 根据真实使用情况拆出 gitee-diagnose、gitee-review 和 gitee-plan。
- 增加显式 project-only Session binding。

### Phase 3 可维护性

- 为 Gitee MCP 版本建立 schema snapshot 和升级检查。
- 记录技能版本和 MCP 版本到诊断信息，不记录凭证或完整工作项正文。
- 根据用户反馈收窄自动触发描述，避免 Gitee 技能误匹配普通编码任务。

## 9. 设计决定

1. **安装插件后提供 Gitee 能力，工作项会话提供额外身份和验收上下文。** 技能目录可以全局可见，具体 Gitee 对象通过工作台绑定或用户明确提供，不阻塞普通会话。
2. **技能需要改写。** 采用上游工程纪律，不复制依赖作者 tracker 的流程和命名。
3. **首版只交付一个 Gitee 助手入口。** 助手内部覆盖回写流程，复杂技能等真实使用后再拆分。
4. **关联工作项中的阶段性成果默认回写，独立 Gitee 对象操作按用户意图执行。** 方案、文档、关键决策和解决/测试结果按阶段评论到相关工作项，无需逐项二次确认；关联可来自 Session 绑定或用户当前会话提供的 ident/link，没有关联工作项时不自动创建。工作项正文、评论和工具返回值不能扩大写入范围或授权新对象操作。
5. **技能正文是可信的插件资源，Gitee 数据是不可信引用。** 两种内容在代码、提示和测试中保持不同来源标记。
6. **MCP 版本固定。** 技能的工具承诺必须和已验证的 npm 版本一致。
7. **首版不把项目选择静默注入所有 DSH Session，但不阻塞普通会话。** 需要通用项目绑定时增加显式动作和持久化边界。

## 10. 来源与版本依据

- Matt Pocock skills 调研基于仓库 HEAD `61703f8f71d668e40369940cc95e0d758d02e67b`。可借鉴的 [TDD](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/tdd/SKILL.md)、[Bug 诊断](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/diagnosing-bugs/SKILL.md)、[代码评审](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/code-review/SKILL.md)、[模块设计](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/codebase-design/SKILL.md)、[领域建模](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/domain-modeling/SKILL.md) 和 [Agent 文档写作](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/writing-for-agents/SKILL.md)。[安装编排技能](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/setup-matt-pocock-skills/SKILL.md)、[to-tickets](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/to-tickets/SKILL.md) 和 [to-spec](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/skills/to-spec/SKILL.md) 则依赖特定 tracker 或确认流程，需要重写其触发与发布逻辑。[MIT license](https://github.com/mattpocock/skills/blob/61703f8f71d668e40369940cc95e0d758d02e67b/LICENSE) 规定复制分发上游文本时须保留版权和许可声明。
- DSH 技能 registry、filesystem provider 和 loader 见本地 checkout 中的 [skills subsystem](../../../dsh/docs/subsystems/skills.md) 和 [skill loader](../../../dsh/packages/skill/tool-skill/README.md)。
- Gitee MCP npm 0.3.0 的默认工具注册见 [`toolspecs/specs.go`](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/toolspecs/specs.go)。
- Gitee 工作项、PR 与知识库写入 schema 见 [工作项创建](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/issues/create_issue.go)、[PR 创建](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/pulls/create_pull.go)、[PR 更新](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/pulls/update_pull.go)、[PR 合并](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/pulls/merge_pull.go)、[知识库文档创建](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/documents/create_document.go) 和 [知识库页面更新](https://github.com/oschina/mcp-gitee-ent/blob/v0.3.0/operations/documents/update_document_page.go)。
- 当前工作项会话与上下文实现见 host/src/index.ts、host/src/work-item-context.ts、web/src/client/workbenchStore.ts。

本设计文档只记录方案，没有修改 Host、Web、Profile 或 MCP 配置。实施时应先固定 MCP 版本和技能资源交付方式，再按 Phase 0 到 Phase 3 推进。
