; 完整版 / 测试版安装器的钩子。只留更新时让出图标处理器 DLL 的那一步：
; 这两版与商业版可以并排装，快捷方式、.xiao 关联都归商业版，这里一概不碰。
; （tauri.full.conf.json / tauri.test.conf.json 里 fileAssociations 已清空，所以模板不会登记 .xiao。）

!macro NSIS_HOOK_PREINSTALL
  ; 更新时资源管理器还映射着旧 DLL，先改名让出路径，否则覆盖会报写入失败
  Delete /REBOOTOK "$INSTDIR\icon-handler\xiao-icon-handler-old.dll"
  ${If} ${FileExists} "$INSTDIR\icon-handler\xiao-icon-handler.dll"
    Delete "$INSTDIR\icon-handler\xiao-icon-handler.dll"
    ${If} ${FileExists} "$INSTDIR\icon-handler\xiao-icon-handler.dll"
      Rename "$INSTDIR\icon-handler\xiao-icon-handler.dll" "$INSTDIR\icon-handler\xiao-icon-handler-old.dll"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; 不摘 VS Code 跳转扩展：商业版可能还装着，摘掉会把另一份也弄坏
  ; 不删图标处理器 CLSID：没登记过 .xiao，CLSID 归商业版
!macroend
