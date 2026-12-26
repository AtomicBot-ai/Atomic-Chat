import { fireEvent, render, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { RenderMarkdown } from '../RenderMarkdown'

vi.mock('@i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

// Mock clipboard API
Object.assign(navigator, {
  clipboard: {
    writeText: vi.fn(),
  },
})

describe('RenderMarkdown', () => {
  it('keeps each chat task independently editable across message remounts', () => {
    const content =
      '- [ ] **Review**\n\nAnother list\n\n- [ ] Review\n\n- [x] Done'
    const first = render(
      <RenderMarkdown
        content={content}
        taskScope={{ threadId: 'tasks', part: 'task-message-0' }}
      />
    )
    const [edited, other, checked] = first.getAllByRole('checkbox')
    expect(edited).toHaveAccessibleName('Review')
    expect(edited).toBeEnabled()
    expect(checked).toBeChecked()
    fireEvent.click(edited)
    fireEvent.click(checked)
    expect(other).not.toBeChecked()
    first.unmount()

    const second = render(
      <RenderMarkdown
        content={content}
        taskScope={{ threadId: 'tasks', part: 'task-message-0' }}
      />
    )
    const tasks = second.getAllByRole('checkbox')
    expect(tasks[0]).toBeChecked()
    expect(tasks[1]).not.toBeChecked()
    expect(tasks[2]).not.toBeChecked()
    second.rerender(
      <RenderMarkdown
        content={content}
        taskScope={{ threadId: 'tasks', part: 'different-message-0' }}
      />
    )
    expect(second.getAllByRole('checkbox')[0]).not.toBeChecked()
    second.rerender(<RenderMarkdown content={content} />)
    expect(second.getAllByRole('checkbox')[0]).toBeDisabled()
  })

  it('repairs whitespace just inside strong markers', () => {
    const { container } = render(
      <RenderMarkdown content="** uncensored-ai-models.pdf **" />
    )

    expect(
      container.querySelector('[data-streamdown="strong"]')
    ).toHaveTextContent('uncensored-ai-models.pdf')
    expect(container.querySelector('.markdown')).not.toHaveTextContent('**')
  })

  it('does not repair strong markers inside inline or fenced code', async () => {
    const content = [
      'Rendered: ** answer **.',
      '',
      'Inline: `** inline **`',
      '',
      '```text',
      '** fenced **',
      '```',
    ].join('\n')
    const { container, findByText } = render(
      <RenderMarkdown content={content} />
    )

    expect(
      container.querySelector('[data-streamdown="strong"]')
    ).toHaveTextContent('answer')
    expect(container.querySelector('code')).toHaveTextContent('** inline **')
    await findByText('** fenced **', { exact: false })
    expect(
      container.querySelector('[data-streamdown="code-block"]')
    ).toHaveTextContent('** fenced **')
  })

  // QA on 2.2.21: the short reply showed its backticks while the long one
  // rendered a chip. Both are what an assistant turn stores after a tool call.
  it.each([
    [
      'The output is `atomic-qa-ok`.',
      'atomic-qa-ok',
      'The output is atomic-qa-ok.',
    ],
    [
      'Готово! Файл `пример.txt` создан на вашем рабочем столе. В нём содержится текст: "Это пример файла.".',
      'пример.txt',
      'Готово! Файл пример.txt создан на вашем рабочем столе. В нём содержится текст: "Это пример файла.".',
    ],
  ])('renders inline code as a chip in %j', (content, code, text) => {
    const { container } = render(
      <RenderMarkdown content={content} enableHtmlPreview />
    )

    const chip = container.querySelector('[data-streamdown="inline-code"]')
    expect(chip?.tagName).toBe('CODE')
    expect(chip).toHaveTextContent(code)
    expect(container.querySelector('.markdown')).toHaveTextContent(text)
    expect(container.querySelector('.markdown')).not.toHaveTextContent('`')
  })

  it.each([
    ['*fine*', 'em'],
    ['_fine_', 'em'],
    ['~~gone~~', 'del'],
    ['[docs](#docs)', 'a'],
    ['# Done', 'h1'],
    ['- one\n- two', 'li'],
  ])(
    'renders short Markdown %j instead of showing its syntax',
    (content, tag) => {
      const { container } = render(<RenderMarkdown content={content} />)

      expect(container.querySelector(tag)).toBeInTheDocument()
    }
  )

  it('turns bare URLs into visibly styled links', () => {
    const { container } = render(
      <RenderMarkdown
        content="Source: https://www.reuters.com/world/example"
        enableHtmlPreview
      />
    )

    const link = container.querySelector('a')
    expect(link).toHaveAttribute(
      'href',
      'https://www.reuters.com/world/example'
    )
    expect(link).toHaveClass('text-blue-600', 'underline', 'underline-offset-2')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('preserves line breaks in model responses (when isUser == undefined)', () => {
    const modelResponseWithNewLines = `This is line 1
    This is line 2
    This is line 3`
    render(<RenderMarkdown content={modelResponseWithNewLines} />)
    const markdownContainer = document.querySelector('.markdown')
    // Line breaks are preserved as newlines in the rendered HTML (not <br> tags)
    const text = markdownContainer?.textContent || ''
    expect(text).toContain('This is line 1')
    expect(text).toContain('This is line 2')
    expect(text).toContain('This is line 3')
  })

  it('preserves line breaks in user message (when isUser == true)', () => {
    const userMessageWithNewlines = `User question line 1
    User question line 2
    User question line 3`
    render(<RenderMarkdown content={userMessageWithNewlines} isUser={true} />)
    const markdownContainer = document.querySelector('.markdown')
    expect(markdownContainer).toBeTruthy()
    // Line breaks are preserved as newlines in the rendered HTML
    const text = markdownContainer?.textContent || ''
    expect(text).toContain('User question line 1')
    expect(text).toContain('User question line 2')
    expect(text).toContain('User question line 3')
  })

  it('preserves line breaks with different line ending types', () => {
    const contentWithDifferentLineEndings = 'Line1\nLine2\r\nLine3\rLine4'
    render(<RenderMarkdown content={contentWithDifferentLineEndings} />)
    const markdownContainer = document.querySelector('.markdown')
    // Line breaks are preserved as newlines in the rendered HTML
    const text = markdownContainer?.textContent || ''
    expect(text).toContain('Line1')
    expect(text).toContain('Line2')
    expect(text).toContain('Line3')
    expect(text).toContain('Line4')
  })

  it('handles empty lines correctly', () => {
    const contentWithEmptyLines =
      'Line 1\n\nLine 3 (after empty line)\n\nLine 5 (after two empty lines)'
    render(<RenderMarkdown content={contentWithEmptyLines} />)
    const markdownContainer = document.querySelector('.markdown')
    const text = markdownContainer?.textContent || ''
    // All content lines should be present
    expect(text).toContain('Line 1')
    expect(text).toContain('Line 3 (after empty line)')
    expect(text).toContain('Line 5 (after two empty lines)')
  })

  describe('LaTeX normalization - dollar sign escaping', () => {
    it('escapes dollar signs followed by numbers to prevent LaTeX interpretation', () => {
      const content = 'The price is $200 for the item'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$200')
    })

    it('handles multiple dollar amounts in the same content', () => {
      const content = 'Items cost $100, $200, and $350 respectively'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$100')
      expect(text).toContain('$200')
      expect(text).toContain('$350')
    })

    it('handles single digit dollar amounts', () => {
      const content = 'Only $5 or $9 available'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$5')
      expect(text).toContain('$9')
    })

    it('handles large dollar amounts', () => {
      const content = 'The total is $1000000 for the project'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$1000000')
    })

    it('preserves dollar amounts in sentences with mixed content', () => {
      const content = 'I paid $50 yesterday and will pay $75 tomorrow.'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$50')
      expect(text).toContain('$75')
    })

    it('does not interfere with actual LaTeX inline math', () => {
      const content = 'The equation $x + y = z$ is simple'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // LaTeX should be rendered (KaTeX will process it)
      expect(katexContainer).toBeTruthy()
    })

    it('does not interfere with actual LaTeX inline math (numerical expression)', () => {
      const content = 'The equation $12 \\times 12 = 144$ is simple'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // LaTeX should be rendered (KaTeX will process it)
      expect(katexContainer).toBeTruthy()
    })

    it('does not interfere with display math blocks', () => {
      const content = '$$\nx^2 + y^2 = r^2\n$$'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Display math should be rendered
      expect(katexContainer).toBeTruthy()
    })

    it('does not interfere with display math blocks (numerical expression)', () => {
      const content = '$$12 \\times 12 = 144$$'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      const katexError = document.querySelector('.katex-error')
      // Display math should be rendered
      expect(katexContainer).toBeTruthy()
      expect(katexError).toBeNull()
    })
  })

  it('does not format 4-space indented text as code blocks', () => {
    const contentWithIndentedText = `Please explain this code block.

    <!DOCTYPE html>
    <html lang="en">
    <body>
        <header>
            <h1>Welcome to My Website</h1>
            <p>A sample HTML document showcasing various HTML elements</p>
        </header>
        
        <nav>
            <a href="#home">Home</a>
            <a href="#about">About</a>
            <a href="#services">Services</a>
            <a href="#contact">Contact</a>
        </nav>
        
        <div class="container">
            <section id="home">
                <h2>Home</h2>
                <div class="card">
                    <p>This is a sample HTML document that demonstrates various HTML elements and their structure.</p>
                    <p>HTML (HyperText Markup Language) is the standard markup language for creating web pages.</p>
                </div>
            </section>
            
        </div>
        
        <footer>
            <p>&copy; ${new Date().getFullYear()} My Sample Website. All rights reserved.</p>
        </footer>
    </body>
    </html>
    `
    render(
      <RenderMarkdown
        content={contentWithIndentedText}
      />
    )
    const markdownContainer = document.querySelector('.markdown')
    const html = markdownContainer?.innerHTML || ''
    expect(html).not.toContain('<pre>')
    expect(html).toContain('<p>')
    // Left and right brackets get escaped as &lt; and &gt; respectively
    expect(html).toContain('&lt;!DOCTYPE html&gt;')
  })
  
  it('formats fenced code blocks correctly', async () => {
    const contentWithFencedCodeBlock = `Please explain this code block.

\`\`\`html
<!DOCTYPE html>
<html lang="en">
<body>
    <header>
        <h1>Welcome to My Website</h1>
        <p>A sample HTML document showcasing various HTML elements</p>
    </header>
    
    <nav>
        <a href="#home">Home</a>
        <a href="#about">About</a>
        <a href="#services">Services</a>
        <a href="#contact">Contact</a>
    </nav>
    
    <div class="container">
        <section id="home">
            <h2>Home</h2>
            <div class="card">
                <p>This is a sample HTML document that demonstrates various HTML elements and their structure.</p>
                <p>HTML (HyperText Markup Language) is the standard markup language for creating web pages.</p>
            </div>
        </section>
    </div>
    
    <footer>
        <p>&copy; ${new Date().getFullYear()} My Sample Website. All rights reserved.</p>
    </footer>
</body>
</html>
\`\`\`
`
    const { container, findByText}  = render(
      <RenderMarkdown
        content={contentWithFencedCodeBlock}
      />
    )
    // Wait for the code content to be rendered (async operation)
    await findByText('<!DOCTYPE html>', { exact: false })
    const markdownContainer = container.querySelector('.markdown')
    const text = markdownContainer?.textContent || ''
    const codeBlock = container.querySelector('[data-streamdown="code-block"]')
      // Check that the code content is present
    expect(text).toContain('<!DOCTYPE html>')
    expect(text).toContain('<html lang="en">')
    expect(text).toContain('Welcome to My Website')
    expect(codeBlock).toBeTruthy()
  })

  it('carries the filename from the fence info string to the DOM', async () => {
    const content = [
      'Here is the stylesheet.',
      '',
      '```css title="styles.css"',
      'body { color: red; }',
      '```',
      '',
    ].join('\n')

    const { container, findByText } = render(
      <RenderMarkdown content={content} enableHtmlPreview />
    )
    await findByText('body', { exact: false })
    expect(
      container.querySelector('[data-code-filename="styles.css"]')
    ).toBeTruthy()
  })

  it('carries the filename from a leading comment when the fence has none', async () => {
    const content =
      ['```js', '// js/main.js', 'const a = 1', '```'].join('\n') + '\n'

    const { container, findByText } = render(
      <RenderMarkdown content={content} enableHtmlPreview />
    )
    await findByText('const', { exact: false })
    expect(
      container.querySelector('[data-code-filename="js/main.js"]')
    ).toBeTruthy()
  })

  it('leaves the filename unset when nothing names the file', async () => {
    const content =
      ['```css', 'body { color: red; }', '```'].join('\n') + '\n'

    const { container, findByText } = render(
      <RenderMarkdown content={content} enableHtmlPreview />
    )
    await findByText('body', { exact: false })
    // The block must actually be a code block, or the assertion below is vacuous.
    expect(container.querySelector('[data-streamdown="code-block"]')).toBeTruthy()
    expect(container.querySelector('[data-code-filename]')).toBeNull()
  })

  it('formats fenced code blocks without lang spec correctly', async () => {
    const contentWithFencedCodeBlock = `Please explain this code block.

\`\`\`
<!DOCTYPE html>
<html lang="en">
<body>
    <header>
        <h1>Welcome to My Website</h1>
        <p>A sample HTML document showcasing various HTML elements</p>
    </header>
    
    <nav>
        <a href="#home">Home</a>
        <a href="#about">About</a>
        <a href="#services">Services</a>
        <a href="#contact">Contact</a>
    </nav>
    
    <div class="container">
        <section id="home">
            <h2>Home</h2>
            <div class="card">
                <p>This is a sample HTML document that demonstrates various HTML elements and their structure.</p>
                <p>HTML (HyperText Markup Language) is the standard markup language for creating web pages.</p>
            </div>
        </section>
    </div>
    
    <footer>
        <p>&copy; ${new Date().getFullYear()} My Sample Website. All rights reserved.</p>
    </footer>
</body>
</html>
\`\`\`
`
    const { container, findByText}  = render(
      <RenderMarkdown
        content={contentWithFencedCodeBlock}
      />
    )
    // Wait for the code content to be rendered (async operation)
    await findByText('<!DOCTYPE html>', { exact: false })
    const markdownContainer = container.querySelector('.markdown')
    const text = markdownContainer?.textContent || ''
    const codeBlock = container.querySelector('[data-streamdown="code-block"]')
      // Check that the code content is present
    expect(text).toContain('<!DOCTYPE html>')
    expect(text).toContain('<html lang="en">')
    expect(text).toContain('Welcome to My Website')
    expect(codeBlock).toBeTruthy()
  })

  describe('LaTeX normalization - display math', () => {
    it('converts \\[...\\] to $$ display math', () => {
      const content = 'Here is math:\n\\[\nx^2 + y^2\n\\]\nDone'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Display math should be rendered by KaTeX
      expect(katexContainer).toBeTruthy()
    })

    it('converts \\[...\\] to $$ display math (numerical expression)', () => {
      const content = 'Here is math:\n\\[\n3^2 + 4^2\n\\]\nDone'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Display math should be rendered by KaTeX
      expect(katexContainer).toBeTruthy()
    })
  })

  describe('LaTeX normalization - inline math', () => {
    it('converts \\(...\\) to $ inline math', () => {
      const content = 'The formula \\(E = mc^2\\) is famous'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Inline math should be rendered
      expect(katexContainer).toBeTruthy()
    })

    it('converts \\(...\\) to $ inline math (numerical expression)', () => {
      const content = 'The formula \\(3^2 + 4^2 = 5^2\\) is famous'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Inline math should be rendered
      expect(katexContainer).toBeTruthy()
    })
  })

  describe('LaTeX normalization - code block preservation', () => {
    it('does not process dollar amounts inside code blocks', () => {
      const content = '```\nconst price = $100\n```'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      // Code blocks should preserve original content
      expect(markdownContainer).toBeTruthy()
      expect(text).toContain('$100')
    })

    it('does not process dollar amounts inside inline code', () => {
      const content = 'Use `$100` in the variable'
      render(<RenderMarkdown content={content} />)
      const markdownContainer = document.querySelector('.markdown')
      const text = markdownContainer?.textContent || ''
      expect(text).toContain('$100')
    })
  })

  describe('LaTeX normalization - HTML tag recognition', () => {
    it('does not treat invalid ("<",">") pairs as HTML tag', () => {
      const content = '$1 < $2, So choose the $1 one.\n\n> quoted content'
      render(<RenderMarkdown content={content} />)
      const katexContainer = document.querySelector('.katex')
      // Should not treat < $2, So choose the $1 one.\n\n> as HTML tag
      expect(katexContainer).toBeNull()
    })
  })
  describe('streaming code blocks under enableHtmlPreview (#263)', () => {
    const bodyText = (container: HTMLElement) =>
      container.querySelector('[data-streamdown="code-block-body"]')
        ?.textContent ?? ''

    it('re-renders a delegated code block when only its last line grows', async () => {
      const { container, rerender } = render(
        <RenderMarkdown content={'```js\nconst first = 100\nconst value = 1'} enableHtmlPreview isStreaming />
      )
      await waitFor(() => expect(bodyText(container)).toContain('const value = 1'))

      // Same start/end line+column for the rebuilt closed fence: only the
      // last line grew, which is exactly what the position memo ignored.
      rerender(
        <RenderMarkdown content={'```js\nconst first = 100\nconst value = 12'} enableHtmlPreview isStreaming />
      )
      await waitFor(() => expect(bodyText(container)).toContain('const value = 12'))

      // Same-length replacement — the case upstream streamdown documents.
      rerender(
        <RenderMarkdown content={'```js\nconst first = 100\nconst value = 34'} enableHtmlPreview isStreaming />
      )
      await waitFor(() => expect(bodyText(container)).toContain('const value = 34'))
    })

    it('copies the latest text once the stream has finished', async () => {
      const { container, rerender } = render(
        <RenderMarkdown content={'```\n{AAAAAAAA}\n{BBBB},{BBBB}\n{CCC},{CCCCC}\n('} enableHtmlPreview isStreaming />
      )
      await waitFor(() => expect(bodyText(container)).toContain('('))

      rerender(
        <RenderMarkdown content={'```\n{AAAAAAAA}\n{BBBB},{BBBB}\n{CCC},{CCCCC}\n(DDDDDDDD)\n```\n'} enableHtmlPreview />
      )
      await waitFor(() => expect(bodyText(container)).toContain('(DDDDDDDD)'))

      const copyButton = container.querySelector(
        '[data-streamdown="code-block-copy-button"]'
      )
      expect(copyButton).toBeTruthy()
      fireEvent.click(copyButton as Element)
      await waitFor(() =>
        // streamdown hands the copy button the fence body, trailing newline
        // included; what matters is that the last line is no longer `(`.
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
          expect.stringMatching(
            /^\{AAAAAAAA\}\n\{BBBB\},\{BBBB\}\n\{CCC\},\{CCCCC\}\n\(DDDDDDDD\)\n*$/
          )
        )
      )
    })
  })
})
