import type {} from '../../notes.types'; // Window preload API declaration for standalone tests.
import { renderMarkdown } from './render-markdown';

// Exercise the real dependency rather than the mocked renderer in preview.spec.ts.
describe('renderMarkdown Mermaid integration', () => {
  it('renders an actual Mermaid diagram and preserves accessible source details', async () => {
    const source = 'flowchart TD\n  A[Start] --> B[Finish]';
    const html = await renderMarkdown(`\`\`\`mermaid\n${source}\n\`\`\``, 'dark');
    const preview = new DOMParser().parseFromString(html, 'text/html');

    expect(preview.querySelector('figure[role="img"] svg')).not.toBeNull();
    expect(preview.querySelector('figure')?.getAttribute('data-source-line')).toBe('1');
    expect(preview.querySelector('figure')?.textContent).toContain('Start');
    expect(preview.querySelector('details code')?.textContent).toBe(`${source}\n`);
  });

  it('does not let diagram directives enable unsafe links or HTML/image labels', async () => {
    const source = [
      '---',
      'config:',
      '  securityLevel: loose',
      '  htmlLabels: true',
      '  imageLabels: true',
      '---',
      'flowchart TD',
      '  A["<img src=\'https://example.invalid/pixel\'>"] --> B[Link]',
      '  click B "javascript:alert(1)"',
    ].join('\n');
    const html = await renderMarkdown(`\`\`\`mermaid\n${source}\n\`\`\``, 'dark');
    const preview = new DOMParser().parseFromString(html, 'text/html');
    const svg = preview.querySelector('figure svg');

    expect(svg).not.toBeNull();
    expect(svg?.querySelector('script, foreignObject, image, [onclick], [onload]')).toBeNull();
    expect(svg?.querySelector('[href^="javascript:"]')).toBeNull();
  });
});
