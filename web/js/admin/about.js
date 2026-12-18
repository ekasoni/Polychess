import crudPage, { thumbCell } from './crud.js';
export default () => crudPage({
  title: 'À propos', lead: 'Textes de la page « Le club » (histoire, valeurs, contact…).', table: 'about_sections', pk: 'section', orderBy: ['section', true], rowName: (r) => r.title, addLabel: 'Nouvelle section',
  columns: [{ label: 'Clé', render: (r) => r.section }, { label: 'Titre', render: (r) => r.title }, { label: '', render: (r) => thumbCell(r.image) }],
  fields: [{ name: 'section', label: 'Clé (sans espace)', required: true, hint: 'Ex. histoire, valeurs, contact. Non modifiable ensuite.' }, { name: 'title', label: 'Titre', required: true }, { name: 'content', label: 'Texte', type: 'textarea', rows: 8, wide: true, required: true }, { name: 'image', label: 'Image', type: 'image', imageFolder: 'about' }],
  beforeSave: (v, row) => { if (row) { const o = { ...v }; delete o.section; return o; } return v; },
});
