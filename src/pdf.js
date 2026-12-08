export function safeFileName(value) {
  const normalized = String(value || 'aviso-de-desmonte').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return normalized.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'aviso-de-desmonte';
}

// Monta o documento PDF da prancha (uma página). Não baixa nada: o botão individual salva com pdf.save
// e o pacote ZIP usa os bytes de reportPdfBytes. Os dois passam pelo mesmo código.
function buildReportPdf(canvas, metadata, config) {
  if (!window.jspdf?.jsPDF) throw new Error('A biblioteca de PDF não carregou. Verifique a conexão e tente novamente.');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [config.report.pageWidthPt, config.report.pageHeightPt], compress: true });
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, config.report.pageWidthPt, config.report.pageHeightPt, undefined, 'FAST');
  pdf.setProperties({ title: metadata.title || 'Aviso de Desmonte', subject: 'Área de influência do desmonte', author: metadata.company || 'Gerador de Aviso de Desmonte' });
  return pdf;
}

export function downloadReportPdf(canvas, metadata, config) {
  const pdf = buildReportPdf(canvas, metadata, config);
  const datePart = metadata.date ? metadata.date.split('-').join('') : new Date().toISOString().slice(0, 10).replace(/-/g, '');
  pdf.save(`${safeFileName(metadata.title || 'aviso-de-desmonte')}-${datePart}.pdf`);
}

// Bytes do mesmo PDF que downloadReportPdf baixa, para o pacote ZIP.
export function reportPdfBytes(canvas, metadata, config) {
  return new Uint8Array(buildReportPdf(canvas, metadata, config).output('arraybuffer'));
}
