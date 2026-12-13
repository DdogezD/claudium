/**
 * Jupyter notebook (.ipynb) on-disk and processed-cell types.
 *
 * On-disk shapes mirror the nbformat v4 JSON. Processed shapes mirror what
 * `utils/notebook.ts` produces for the Read tool.
 */

export type NotebookCellType = 'code' | 'markdown' | 'raw'

export type NotebookOutputImage = {
  /** Base64-encoded image bytes (whitespace stripped). */
  image_data: string
  media_type: 'image/png' | 'image/jpeg'
}

/**
 * Outputs exactly as stored in an .ipynb file (nbformat v4 `outputs`).
 */
export type NotebookCellOutput =
  | {
      output_type: 'stream'
      name?: string
      text?: string | string[]
    }
  | {
      output_type: 'execute_result' | 'display_data'
      data?: Record<string, string | string[]>
      metadata?: Record<string, unknown>
      execution_count?: number | null
    }
  | {
      output_type: 'error'
      ename: string
      evalue: string
      traceback: string[]
    }

/**
 * A cell as stored in an .ipynb file.
 */
export type NotebookCell = {
  cell_type: NotebookCellType
  /** Stable cell id (nbformat >= 4.5). */
  id?: string
  source: string | string[]
  metadata: Record<string, unknown>
  execution_count?: number | null
  outputs?: NotebookCellOutput[]
}

export type NotebookLanguageInfo = {
  name?: string
  version?: string
  [key: string]: unknown
}

/**
 * A full parsed notebook document.
 */
export type NotebookContent = {
  cells: NotebookCell[]
  metadata: {
    language_info?: NotebookLanguageInfo
    [key: string]: unknown
  }
  nbformat: number
  nbformat_minor: number
}

/**
 * A processed output attached to a `NotebookCellSource`.
 */
export type NotebookCellSourceOutput = {
  output_type: 'stream' | 'execute_result' | 'display_data' | 'error'
  text?: string
  image?: NotebookOutputImage
}

/**
 * A processed cell as returned by `readNotebook` for the Read tool.
 */
export type NotebookCellSource = {
  cellType: NotebookCellType
  source: string
  execution_count?: number
  cell_id: string
  language?: string
  outputs?: NotebookCellSourceOutput[]
}
