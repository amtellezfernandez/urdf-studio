import { useEffect, useState } from "react";
import type { RobotChoice } from "@/features/urdf/github/iluGitHubImport";
import type { URDFCandidate } from "@/features/urdf/github/githubRepo";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";

function MeshStatus({ choice }: { choice: RobotChoice }) {
  const [result, setResult] = useState<URDFCandidate>();
  useEffect(() => {
    let active = true;
    choice.inspect?.().then(candidate => {
      if (active) setResult(candidate);
    });
    return () => { active = false; };
  }, [choice]);

  if (!choice.inspect) return null;
  if (!result) return <span role="status">Checking mesh references…</span>;
  if (result.hasUnsupportedFormats) return <span>Unsupported formats: {result.unsupportedFormats?.join(", ")}</span>;
  if (result.unmatchedMeshReferences?.length) {
    return <span>{result.unmatchedMeshReferences.length} unresolved mesh references</span>;
  }
  return <span>{result.hasUnsupportedFormats === false ? "Mesh references checked" : "Mesh check unavailable"}</span>;
}

export function RobotPicker({ choices, onLoad, onClose }: {
  choices: RobotChoice[];
  onLoad: (path: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<RobotChoice>();
  const matches = choices.filter(choice => choice.path.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>Choose a robot</DialogTitle>
        <DialogDescription>Select a file to load its robot and assets.</DialogDescription>
        <Input placeholder="Search robot files" value={search} onChange={event => {
          setSearch(event.target.value);
          setSelected(undefined);
        }} />
        <div className="max-h-[45vh] overflow-y-auto space-y-1">
          {matches.map(choice => (
            <button type="button" key={choice.path} aria-pressed={choice === selected}
              className="block w-full break-all rounded border border-transparent p-2 text-left text-sm hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted"
              onClick={() => setSelected(choice)}>
              {choice.path}
            </button>
          ))}
          {!matches.length && <p>No matching files</p>}
        </div>
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <div>{selected && <MeshStatus key={selected.path} choice={selected} />}</div>
          <Button type="button" disabled={!selected} onClick={() => selected && onLoad(selected.path)}>Load</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
