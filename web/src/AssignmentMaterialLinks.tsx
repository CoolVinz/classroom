import { useId } from "react";

export type MaterialLink = { title: string; url: string };
type EditableLink = MaterialLink & { id: string };

export const editableMaterialLinks = (links: MaterialLink[]): EditableLink[] => links.map((link) => ({ ...link, id: crypto.randomUUID() }));

export function AssignmentMaterialLinks({ links }: { links: MaterialLink[] }) {
  const heading = useId();
  return links.length ? <section className="assignment-material-links" aria-labelledby={heading}>
    <h3 id={heading}>ลิงก์สื่อการเรียน</h3>
    <ul>{links.map((link, index) => <li key={index}>
      <a href={link.url} target="_blank" rel="noopener noreferrer">{link.title} ↗</a>
    </li>)}</ul>
  </section> : null;
}

export function MaterialLinkFields({ links, onChange }: { links: EditableLink[]; onChange: (links: EditableLink[]) => void }) {
  return <fieldset className="assessment-rubric">
    <legend>ลิงก์สื่อการเรียน</legend>
    {links.map((link, index) => <div key={link.id} className="material-link-fields">
      <label>ชื่อสื่อ {index + 1}<input value={link.title} required maxLength={120}
        onChange={(event) => onChange(links.map((item) => item.id === link.id ? { ...item, title: event.target.value } : item))}/></label>
      <label>URL {index + 1}<input type="url" value={link.url} required maxLength={2048} placeholder="https://"
        onChange={(event) => onChange(links.map((item) => item.id === link.id ? { ...item, url: event.target.value } : item))}/></label>
      <button type="button" className="button button-quiet" aria-label={`ลบลิงก์ ${index + 1}`}
        onClick={() => onChange(links.filter((item) => item.id !== link.id))}>ลบ</button>
    </div>)}
    <button type="button" className="button button-quiet" disabled={links.length >= 10}
      onClick={() => onChange([...links, ...editableMaterialLinks([{ title: "", url: "" }])])}>เพิ่มลิงก์</button>
  </fieldset>;
}
