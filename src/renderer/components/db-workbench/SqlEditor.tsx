import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { sql, MySQL, PostgreSQL, StandardSQL } from '@codemirror/lang-sql'
import { oneDark } from '@codemirror/theme-one-dark'
import { autocompletion, completionKeymap } from '@codemirror/autocomplete'
import type { NativeDbType } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'

export type SqlExecuteMode = 'selected' | 'all' | 'current'

export interface SqlSelectionInfo {
  selectedText: string
  cursorOffset: number
}

export interface SqlEditorHandle {
  getSelectionInfo: () => SqlSelectionInfo
  focus: () => void
}

interface SqlEditorProps {
  value: string
  dialect: NativeDbType
  schema?: Record<string, string[]>
  onChange: (value: string) => void
  onSelectionChange?: (info: SqlSelectionInfo) => void
  onExecute: (sql: string, mode: SqlExecuteMode, cursorOffset: number) => void
}

function buildThemeExtension(isDark: boolean) {
  if (isDark) {
    return [
      oneDark,
      EditorView.theme({
        '&': { backgroundColor: '#0d111a', height: '100%' },
        '.cm-gutters': {
          backgroundColor: '#0b0e14',
          borderRight: '1px solid #1e293b',
          color: '#475569'
        },
        '.cm-activeLine': { backgroundColor: 'rgba(56, 189, 248, 0.05)' }
      })
    ]
  }
  return [
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    EditorView.theme({
      '&': { backgroundColor: '#ffffff', color: '#0f172a', height: '100%' },
      '.cm-content': { caretColor: '#0284c7' },
      '.cm-gutters': {
        backgroundColor: '#f8fafc',
        borderRight: '1px solid #e2e8f0',
        color: '#94a3b8'
      },
      '.cm-activeLine': { backgroundColor: 'rgba(14, 165, 233, 0.06)' },
      '.cm-activeLineGutter': { backgroundColor: '#f1f5f9', color: '#475569' }
    })
  ]
}

export const SqlEditor = forwardRef<SqlEditorHandle, SqlEditorProps>(
  ({ value, dialect, schema, onChange, onSelectionChange, onExecute }, ref) => {
    const resolvedTheme = useWorkbenchStore((s) => s.resolvedTheme)
    const containerRef = useRef<HTMLDivElement>(null)
    const viewRef = useRef<EditorView | null>(null)
    const sqlCompRef = useRef(new Compartment())
    const themeCompRef = useRef(new Compartment())
    const onChangeRef = useRef(onChange)
    const onSelectionChangeRef = useRef(onSelectionChange)
    const onExecuteRef = useRef(onExecute)
    onChangeRef.current = onChange
    onSelectionChangeRef.current = onSelectionChange
    onExecuteRef.current = onExecute

    useImperativeHandle(ref, () => ({
      getSelectionInfo: () => {
        const view = viewRef.current
        if (!view) return { selectedText: '', cursorOffset: 0 }
        const sel = view.state.selection.main
        return {
          selectedText: sel.from !== sel.to ? view.state.sliceDoc(sel.from, sel.to) : '',
          cursorOffset: sel.head
        }
      },
      focus: () => {
        viewRef.current?.focus()
      }
    }))

    const resolveSqlExt = () => {
      const langDialect =
        dialect === 'postgres' ? PostgreSQL : dialect === 'oracle' ? StandardSQL : MySQL
      return sql({
        dialect: langDialect,
        schema: schema || {},
        upperCaseKeywords: true
      })
    }

    useEffect(() => {
      if (!containerRef.current) return

      const runShortcut = keymap.of([
        {
          key: 'Mod-Enter',
          run: (view) => {
            const sel = view.state.selection.main
            if (sel.from !== sel.to) {
              const selected = view.state.sliceDoc(sel.from, sel.to)
              onExecuteRef.current(selected, 'selected', sel.head)
            } else {
              onExecuteRef.current(view.state.doc.toString(), 'all', sel.head)
            }
            return true
          }
        },
        {
          key: 'Mod-Shift-Enter',
          run: (view) => {
            const sel = view.state.selection.main
            onExecuteRef.current(view.state.doc.toString(), 'all', sel.head)
            return true
          }
        },
        {
          key: 'Alt-Mod-Enter',
          run: (view) => {
            const sel = view.state.selection.main
            onExecuteRef.current(view.state.doc.toString(), 'current', sel.head)
            return true
          }
        }
      ])

      const state = EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          history(),
          autocompletion(),
          themeCompRef.current.of(buildThemeExtension(resolvedTheme === 'dark')),
          sqlCompRef.current.of(resolveSqlExt()),
          runShortcut,
          keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
          placeholder(
            'Write one or more SQL statements separated by `;`... ⌘↵ runs selection (or all statements), ⌥⌘↵ runs current statement'
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString())
            }
            if (update.selectionSet || update.docChanged) {
              const sel = update.state.selection.main
              const selectedText =
                sel.from !== sel.to ? update.state.sliceDoc(sel.from, sel.to) : ''
              onSelectionChangeRef.current?.({
                selectedText,
                cursorOffset: sel.head
              })
            }
          })
        ]
      })

      const view = new EditorView({ state, parent: containerRef.current })
      viewRef.current = view

      return () => {
        view.destroy()
        viewRef.current = null
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dialect])

    // Reconfigure CodeMirror theme live when OS light/dark mode switches
    useEffect(() => {
      if (!viewRef.current) return
      viewRef.current.dispatch({
        effects: themeCompRef.current.reconfigure(buildThemeExtension(resolvedTheme === 'dark'))
      })
    }, [resolvedTheme])

    // Update autocomplete schema dynamically as user browses tables
    useEffect(() => {
      if (!viewRef.current) return
      viewRef.current.dispatch({
        effects: sqlCompRef.current.reconfigure(resolveSqlExt())
      })
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [schema, dialect])

    // Sync external value updates (e.g. clicking Format SQL, Saved Query, or Quick Select)
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      const current = view.state.doc.toString()
      if (value !== current) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value }
        })
      }
    }, [value])

    return <div ref={containerRef} className="h-full w-full overflow-hidden" />
  }
)

SqlEditor.displayName = 'SqlEditor'
