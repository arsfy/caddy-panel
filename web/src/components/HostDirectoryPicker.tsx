import { useState } from "react"
import { api } from "@/lib/api"
import type { HostDirectory, HostDirectoryListing } from "@/lib/types"
import { Button } from "@/components/ui/button"

type SelectedDirectory = HostDirectory & { managed: boolean }

function displayPath(directory: HostDirectory) {
  return directory.path === "." ? directory.root : directory.root + "/" + directory.path
}

export function HostDirectoryPicker({
  selected,
  onSelect,
}: {
  selected: SelectedDirectory | null
  onSelect: (directory: SelectedDirectory | null) => void
}) {
  const [listing, setListing] = useState<HostDirectoryListing | null>(null)
  const [directory, setDirectory] = useState<SelectedDirectory | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  async function browse(next: SelectedDirectory | null) {
    setLoading(true)
    setError("")
    try {
      const result = await api.hostDirectories(next || undefined)
      setListing(result)
      setDirectory(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法读取宿主机目录")
    } finally {
      setLoading(false)
    }
  }

  if (selected) {
    return (
      <div className="space-y-2">
        <p className="break-all font-mono text-zinc-200">{displayPath(selected)}</p>
        {!selected.managed && <p className="text-amber-300">首次挂载此目录会重建 Caddy 容器，可能短暂中断站点服务。</p>}
        <Button size="sm" variant="outline" onClick={() => onSelect(null)}>取消选择</Button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {!listing && (
        <Button size="sm" variant="outline" disabled={loading} onClick={() => browse(null)}>
          {loading ? "正在读取目录…" : "浏览宿主机目录"}
        </Button>
      )}
      {listing && (
        <div className="space-y-2 rounded-md border border-zinc-800 p-2">
          {directory && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => {
                  if (directory.path === ".") {
                    void browse(null)
                    return
                  }
                  const parent = directory.path.split("/").slice(0, -1).join("/") || "."
                  void browse({ ...directory, path: parent })
                }}
              >上一级</Button>
              <Button size="sm" variant="secondary" disabled={loading} onClick={() => onSelect(directory)}>
                选择此目录
              </Button>
              <span className="w-full break-all font-mono text-zinc-300">{displayPath(directory)}</span>
            </div>
          )}
          <div className="max-h-32 space-y-1 overflow-y-auto">
            {directory
              ? listing.names.map((name) => (
                <button
                  key={name}
                  type="button"
                  disabled={loading}
                  className="block w-full break-all rounded p-1 text-left font-mono hover:bg-zinc-800"
                  onClick={() => browse({
                    ...directory,
                    path: directory.path === "." ? name : directory.path + "/" + name,
                  })}
                >{name}</button>
              ))
              : listing.roots.map((root) => (
                <button
                  key={root.path}
                  type="button"
                  disabled={loading}
                  className="block w-full break-all rounded p-1 text-left font-mono hover:bg-zinc-800"
                  onClick={() => browse({ root: root.path, path: ".", managed: root.managed })}
                >{root.path}</button>
              ))}
            {directory && listing.names.length === 0 && <p className="text-zinc-400">此目录没有子目录。</p>}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-red-400">{error}</p>}
    </div>
  )
}
