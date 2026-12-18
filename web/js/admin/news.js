import crudPage, { thumbCell, yesNo } from './crud.js';
import { fmtDate } from '../ui.js';
export default () => crudPage({
  title: 'Actualités', lead: 'Articles publiés sur le site. Séparez les paragraphes par une ligne vide.', table: 'news', orderBy: ['created_at', false], searchKeys: ['title', 'category'], rowName: (r) => r.title, addLabel: 'Nouvel article',
  select: 'id,title,slug,content,excerpt,image,category,views,is_published,published_at,created_at',
  columns: [{ label: '', render: (r) => thumbCell(r.image) }, { label: 'Titre', render: (r) => r.title }, { label: 'Publié', render: (r) => yesNo(r.is_published) }, { label: 'Date', render: (r) => fmtDate(r.published_at ?? r.created_at) }, { label: 'Vues', num: true, render: (r) => r.views ?? 0 }],
  defaults: { is_published: true },
  fields: [{ name: 'title', label: 'Titre', required: true, wide: true, maxlength: 160 }, { name: 'slug', label: 'Adresse de la page', hint: 'Laissez vide pour la générer depuis le titre.' }, { name: 'category', label: 'Catégorie' },
    { name: 'excerpt', label: 'Résumé', type: 'textarea', rows: 2, wide: true, maxlength: 300 }, { name: 'content', label: 'Texte', type: 'textarea', rows: 10, wide: true, required: true }, { name: 'image', label: 'Image de couverture', type: 'image', imageFolder: 'news' },
    { name: 'is_published', label: 'Publié sur le site', type: 'checkbox' }, { name: 'published_at', label: 'Date de publication', type: 'datetime-local', hint: 'Vide : publié maintenant.' }],
  beforeSave: (v) => { const o = { ...v }; if (!o.slug) delete o.slug; if (o.is_published && !o.published_at) o.published_at = new Date().toISOString(); return o; },
});
