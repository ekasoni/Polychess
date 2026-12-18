import crudPage, { thumbCell, yesNo } from './crud.js';
export default () => crudPage({
  title: 'Partenaires', table: 'sponsors', orderBy: ['sort_order', true], reorder: 'sort_order', searchKeys: ['name'], rowName: (r) => r.name, addLabel: 'Nouveau partenaire', defaults: { is_active: true, sort_order: 0 },
  columns: [{ label: '', render: (r) => thumbCell(r.logo) }, { label: 'Nom', render: (r) => r.name }, { label: 'Site', render: (r) => r.website ?? '—' }, { label: 'Actif', render: (r) => yesNo(r.is_active) }],
  fields: [{ name: 'name', label: 'Nom', required: true }, { name: 'website', label: 'Site web', type: 'url', placeholder: 'https://…' }, { name: 'category', label: 'Catégorie' }, { name: 'description', label: 'Description', type: 'textarea', rows: 3, wide: true }, { name: 'logo', label: 'Logo', type: 'image', imageFolder: 'sponsors', maxSide: 600 }, { name: 'sort_order', label: 'Ordre', type: 'number', min: 0 }, { name: 'is_active', label: 'Affiché sur le site', type: 'checkbox' }],
});
