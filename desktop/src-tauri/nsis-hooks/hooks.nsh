; NSIS 钩子：桌面快捷方式、.xiao 文件图标与文件关联
;
; 快捷方式一律用模板的 ${PRODUCTNAME} 命名（现在就是 app.brand.json 的 name）：
;   开始菜单那份模板在安装段里就建好了，这里不碰；
;   桌面那份模板只在静默/被动安装或完成页勾选时才建，GUI 安装里由 POSTINSTALL 补上。
;
; ⚠ 本文件 include 在模板第 31 行，而 `!define PRODUCTNAME` 在第 36 行、`Var
;   NoShortcutMode` 在第 70 行。**宏体延迟到 !insertmacro 才展开，函数体不是**：
;   宏里写 $NoShortcutMode 与 ${PRODUCTNAME} 都对，一挪进 Function 就成了未定义符号，
;   而 NSIS 只留一句 warning 6000 就当字面量塞进去——`$NoShortcutMode = 0` 因此**恒为
;   真**，`${PRODUCTNAME}` 则变成一个不存在的文件名。所以下面只用宏，不写 Function。
;
; 卸载侧不用补删快捷方式：模板删的就是 ${PRODUCTNAME}.lnk。
;
; 卸载还要顺手摘掉编辑器里那个跳转扩展（不然应用没了，扩展还赖在 VS Code 里）。
; 找编辑器只能在这里重抄一份候选表：应用正在被删，问不到它自己的检测结果
; （jump.rs 的 EDITOR_CANDIDATES）。装没装过都调一次 —— 没装时 CLI 只是说一句
; 「not installed」，不报错。
; 注意：这是 Unicode 构建的 NSIS，本文件必须带 UTF-8 BOM，否则中文名会变乱码。

!macro NSIS_HOOK_PREINSTALL
  ; 更新时代替模板去清图标处理器：资源管理器把这张 DLL 映射在自家进程里，文件就此上锁，
  ; 模板那段 Delete 删不动、紧接着的 File 覆盖会直接报「写入失败」把安装弹回来。
  ; Windows 允许改名正在使用的文件（不许删），所以先改名让出路径；新的那份照原路径写进去。
  ; 上一次留下的旧镜像（还映射在资源管理器里）只能排到重启后删
  Delete /REBOOTOK "$INSTDIR\icon-handler\xiao-icon-handler-old.dll"
  ${If} ${FileExists} "$INSTDIR\icon-handler\xiao-icon-handler.dll"
    Delete "$INSTDIR\icon-handler\xiao-icon-handler.dll"
    ${If} ${FileExists} "$INSTDIR\icon-handler\xiao-icon-handler.dll"
      Rename "$INSTDIR\icon-handler\xiao-icon-handler.dll" "$INSTDIR\icon-handler\xiao-icon-handler-old.dll"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 桌面快捷方式：模板只在静默/被动安装或完成页勾选时才建，GUI 安装里补这一份。
  ; 用户在向导里选了「不创建快捷方式」（/NS）就别硬塞
  ${If} $NoShortcutMode = 0
    ; 用模板的 AppUserModelID：任务栏图标归组、固定到任务栏都靠它
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  ; .xiao 的文件图标：（1）兜底那份 DefaultIcon；（2）按图种挑脸的 shell 扩展。
  ; 类名从 .xiao 的关联现读，不写死：模板那串来自 tauri.conf 的 name，改了这里跟着走；
  ; 卸载时模板把 $0 这个键整个删掉，shellex 子键一并带走，不留尾巴
  ReadRegStr $0 SHCTX "Software\Classes\.xiao" ""
  ${If} $0 != ""
    ; 兜底：透明底的猫脸（icons/xiao-file.ico）。模板把 DefaultIcon 指到 exe 的第 0 枚，
    ; 那是带白底的**应用**图标——文件图标跟着它走就成了白底方块
    ${If} ${FileExists} "$INSTDIR\xiao-file.ico"
      WriteRegStr SHCTX "Software\Classes\$0\DefaultIcon" "" "$INSTDIR\xiao-file.ico,0"
    ${EndIf}

    ; 主路：扩展名那一格挂不了「每个文件一张」，改由 shell 扩展按容器里的图种挑。
    ; 这串 GUID 与 icon-handler/src/lib.rs 的 CLSID_HANDLER 必须一字不差
    ${If} ${FileExists} "$INSTDIR\icon-handler\xiao-icon-handler.dll"
      WriteRegStr SHCTX "Software\Classes\$0\shellex\IconHandler" "" "{8F2E4A71-3D55-4B0C-9E21-6C7D1A0B5E34}"
      WriteRegStr SHCTX "Software\Classes\CLSID\{8F2E4A71-3D55-4B0C-9E21-6C7D1A0B5E34}\InprocServer32" "" "$INSTDIR\icon-handler\xiao-icon-handler.dll"
      ; 资源管理器在自己的线程上问图标：必须是套间线程模型
      WriteRegStr SHCTX "Software\Classes\CLSID\{8F2E4A71-3D55-4B0C-9E21-6C7D1A0B5E34}\InprocServer32" "ThreadingModel" "Apartment"
    ${EndIf}

    ; 资源管理器按扩展名缓存图标：不发这一下通知，重装完看到的还是白底那张
    !insertmacro UPDATEFILEASSOC
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; 图标处理器的 CLSID 是挂在 HKCR\CLSID 下的独立一格，不随 ProgID 一起走，得单独摘。
  ; 静默更新也会跑到这儿（模板的 /UPDATE 只是跳过快捷方式那段），而更新时 DLL 正被新的
  ; 覆盖、沿用同一份额——所以只在真卸载时删，否则更新一次图标扩展就没了
  ${If} $UpdateMode <> 1
    DeleteRegKey SHCTX "Software\Classes\CLSID\{8F2E4A71-3D55-4B0C-9E21-6C7D1A0B5E34}"
  ${EndIf}

  ; 摘掉编辑器里的跳转扩展：候选表的三个安装根，谁在就摘谁。
  ; 参数**不带引号**：NSIS 的宏参是纯文本替换，带了引号就变成
  ; `""$LOCALAPPDATA\Programs"\Microsoft VS Code\..."` 这种废串——宏体里那对引号才是真的
  !insertmacro DropJumpExt $LOCALAPPDATA\Programs
  !insertmacro DropJumpExt $PROGRAMFILES64
  !insertmacro DropJumpExt $PROGRAMFILES32
  ; 只装在 PATH 上那份的（connect_editor 也认这一支）：末尾交给 PATH 自己解析
  nsExec::ExecToLog 'cmd /c code --uninstall-extension catcodeai-uml.uml-jump'
  nsExec::ExecToLog 'cmd /c code --uninstall-extension xiao-agent.uml-jump'
!macroend

; 在一个安装根下把候选编辑器的 CLI 各试一遍（名字与 jump.rs 的 EDITOR_CANDIDATES 同表）。
; 两任扩展 ID 都摘：publisher 从 xiao-agent 换成 catcodeai-uml 后它们是两个扩展，
; 只摘新版会把改名前的旧版留在编辑器里。
;
; 必须经 cmd 起：nsExec 用的 CreateProcess **不吃 .cmd**，直接执行会 ERROR_BAD_EXE_FORMAT。
; 用 ExecToLog 而不是 Exec：应用正被卸载，命令行闪出来很难看；输出进卸载日志。
; 没装过扩展也照样调——CLI 只说一句「not installed」，不是错。
;
; 宏参写 ${Root} 而不是 $Root：$ 那个形式是**变量**引用，宏参里没有这个变量，NSIS 只留一句
; warning 6000 就把 $Root\Microsoft 整串当未知量扔掉——命令退化成 `\Microsoft VS Code\bin\
; code.cmd`，FileExists 恒假，卸载静默什么也不做（跟文件头那个 ⚠ 同一个家族）。
; 调用处仍**不带引号**：宏参是纯文本替换，带引号会变成 `""$LOCALAPPDATA\Programs"\Microsoft..."`。
; @param Root 安装根（$LOCALAPPDATA\Programs / $PROGRAMFILES64 / $PROGRAMFILES32）
!macro DropJumpExt Root
  ${If} ${FileExists} "${Root}\Microsoft VS Code\bin\code.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Microsoft VS Code\bin\code.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Microsoft VS Code\bin\code.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\Microsoft VS Code Insiders\bin\code-insiders.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Microsoft VS Code Insiders\bin\code-insiders.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Microsoft VS Code Insiders\bin\code-insiders.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\VSCodium\bin\codium.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\VSCodium\bin\codium.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\VSCodium\bin\codium.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\Cursor\bin\cursor.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Cursor\bin\cursor.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Cursor\bin\cursor.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\Windsurf\bin\windsurf.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Windsurf\bin\windsurf.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Windsurf\bin\windsurf.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\Trae\bin\trae.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Trae\bin\trae.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Trae\bin\trae.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
  ${If} ${FileExists} "${Root}\Kiro\bin\kiro.cmd"
    nsExec::ExecToLog 'cmd /c ""${Root}\Kiro\bin\kiro.cmd" --uninstall-extension catcodeai-uml.uml-jump"'
    nsExec::ExecToLog 'cmd /c ""${Root}\Kiro\bin\kiro.cmd" --uninstall-extension xiao-agent.uml-jump"'
  ${EndIf}
!macroend
