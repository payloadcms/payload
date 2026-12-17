import { describe, expect, it } from 'vitest'

import { HtmlDiff } from './index.js'

const deletionBoundaryHTML = {
  end: '<span class="sr-only">. End deleted text. </span>',
  start: '<span class="sr-only"> Deleted text: </span>',
}

function compare({ from, to }: { from: string; to: string }) {
  return new HtmlDiff(from, to, {
    deletionBoundaryHTML,
    tokenizeByCharacter: true,
  }).getSideBySideContents()
}

describe('spoken deletion boundaries', () => {
  it.each([
    { from: 'a  b', to: 'a b' },
    { from: 'a b', to: 'a  b' },
    { from: 'a\tb', to: 'a b' },
    { from: 'a\nb', to: 'a b' },
  ])('should preserve whitespace-only changes from $from to $to', ({ from, to }) => {
    const [previous, current] = compare({ from: `<p>${from}</p>`, to: `<p>${to}</p>` })

    expect(previous).toBe(`<p data-seq="1">${from}</p>`)
    expect(current).toBe(`<p data-seq="1">${to}</p>`)
    expect(previous).not.toContain('Deleted text')
    expect(current).not.toContain('Deleted text')
  })

  it('should identify only the deleted words in their original position', () => {
    const [previous, current] = compare({
      from: '<p>The quick brown fox</p>',
      to: '<p>The brown fox</p>',
    })

    expect(previous).toContain(
      `The <span data-match-type="delete">${deletionBoundaryHTML.start}quick ${deletionBoundaryHTML.end}</span>brown fox`,
    )
    expect(current).not.toContain('Deleted text')
  })

  it('should group a replacement within a word instead of interrupting its letters', () => {
    const [previous] = compare({ from: '<p>The cats sleep</p>', to: '<p>The cat sleep</p>' })

    expect(previous).toContain(`${deletionBoundaryHTML.start}cats${deletionBoundaryHTML.end}`)
    expect(previous).not.toContain(`${deletionBoundaryHTML.start}s${deletionBoundaryHTML.end}`)
  })

  it('should keep changed times together', () => {
    const [previous] = compare({
      from: '<p>December 4, 12:30 PM</p>',
      to: '<p>December 4, 12:45 PM</p>',
    })

    expect(previous).toContain(`${deletionBoundaryHTML.start}12:30${deletionBoundaryHTML.end}`)
  })

  it.each([
    { from: '这是测试文本', to: '这是测试文字', unchanged: '这是测试文', deleted: '本' },
    { from: '今日は晴れです', to: '今日は雨です', unchanged: '今日は', deleted: '晴れ' },
  ])('should preserve unchanged characters in $from', ({ from, to, unchanged, deleted }) => {
    const [previous] = compare({ from: `<p>${from}</p>`, to: `<p>${to}</p>` })

    expect(previous).toContain(
      `${unchanged}<span data-match-type="delete">${deletionBoundaryHTML.start}${deleted}${deletionBoundaryHTML.end}</span>`,
    )
  })

  it('should preserve Thai content when only adding text', () => {
    const [previous] = compare({ from: '<p>ทดสอบข้อความ</p>', to: '<p>ทดสอบข้อความใหม่</p>' })

    expect(previous).not.toContain('Deleted text')
  })

  it('should identify separate deletion ranges without marking unchanged words', () => {
    const [previous] = compare({
      from: '<p>The quick fox and lazy dog</p>',
      to: '<p>The fox and dog</p>',
    })

    expect(previous.match(/Deleted text:/g)).toHaveLength(2)
    expect(previous).toContain(`${deletionBoundaryHTML.start}quick ${deletionBoundaryHTML.end}`)
    expect(previous).toContain(`${deletionBoundaryHTML.start} lazy${deletionBoundaryHTML.end}`)
  })

  it('should preserve paragraphs and formatting around deleted content', () => {
    const [previous] = compare({
      from: '<p>Keep <strong>old</strong></p><p>Second paragraph</p>',
      to: '<p>Keep <strong>new</strong></p><p>Second paragraph</p>',
    })

    expect(previous).toContain(
      `<strong data-seq="2"><span data-match-type="delete">${deletionBoundaryHTML.start}old${deletionBoundaryHTML.end}</span></strong></p><p`,
    )
    expect(previous).toContain('Second paragraph</p>')
  })

  it.each([
    { from: '<p>Same value</p>', to: '<p>Same value</p>' },
    { from: '<p>The fox</p>', to: '<p>The quick fox</p>' },
  ])('should omit deletion cues for unchanged and addition-only values', ({ from, to }) => {
    const [previous, current] = compare({ from, to })

    expect(previous).not.toContain('Deleted text')
    expect(current).not.toContain('Deleted text')
  })
})
