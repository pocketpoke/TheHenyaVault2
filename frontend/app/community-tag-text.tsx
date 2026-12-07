'use client';

import { rulesExtended, SimpleMarkdown } from 'discord-markdown-parser';
import { Fragment, useState, type ReactNode } from 'react';
import type { DiscordEmojiIds } from './discord-emojis';
import EmoteImage from './emote-image';

const parseTag = SimpleMarkdown.parserFor({
  ...rulesExtended,
  shortcode: {
    order: rulesExtended.emoji.order,
    match: SimpleMarkdown.inlineRegex(/^:([\w]{2,32}):/),
    parse: match => ({ name: match[1] }),
  },
});
type Node = ReturnType<typeof parseTag>[number];

function parse(text: string) {
  return parseTag(text, { inline: true });
}

function plainNode(node: Node): string {
  if (node.type === 'emoji' || node.type === 'shortcode') return ':' + node.name + ':';
  if (node.type === 'spoiler') return '[spoiler]';
  if (node.type === 'br' || node.type === 'newline') return ' ';
  if (node.type === 'everyone' || node.type === 'here') return '@' + node.type;
  if (node.type === 'user' || node.type === 'role' || node.type === 'channel') {
    const prefix = node.type === 'channel' ? '#' : node.type === 'role' ? '@&' : '@';
    return '<' + prefix + node.id + '>';
  }
  if (node.type === 'timestamp') return '<t:' + node.timestamp + ':' + node.format + '>';
  if (node.type === 'image') return node.alt ?? '';
  if (Array.isArray(node.content)) return node.content.map(plainNode).join('');
  return typeof node.content === 'string' ? node.content : '';
}

export function plainCommunityTag(labels: string[]) {
  return labels.map(label => parse(label).map(plainNode).join('')).join(' · ');
}

function Spoiler({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  return <span className="discord-spoiler">
    {revealed ? children : <button type="button" onClick={() => setRevealed(true)}>Reveal spoiler</button>}
  </span>;
}

function renderNode(node: Node, emojiIds: DiscordEmojiIds, interactive: boolean): ReactNode {
  if (node.type === 'emoji' || node.type === 'shortcode') {
    const id = node.type === 'emoji' ? node.id : Object.hasOwn(emojiIds, node.name) ? emojiIds[node.name] : null;
    const label = ':' + node.name + ':';
    return typeof id === 'string' && /^\d{17,20}$/.test(id)
      ? <EmoteImage key={id} src={'/emotes?provider=discord&id=' + id} text={label} />
      : label;
  }
  if (node.type === 'spoiler') {
    return interactive ? <Spoiler>{renderNodes(node.content, emojiIds, interactive)}</Spoiler>
      : <span className="discord-spoiler">Spoiler</span>;
  }
  const content = Array.isArray(node.content) ? renderNodes(node.content, emojiIds, interactive) : plainNode(node);
  switch (node.type) {
    case 'strong': case 'heading': return <strong>{content}</strong>;
    case 'em': return <em>{content}</em>;
    case 'underline': return <u>{content}</u>;
    case 'strikethrough': return <s>{content}</s>;
    case 'inlineCode': return <code>{content}</code>;
    case 'codeBlock': return <code className="discord-code-block">{content}</code>;
    case 'blockQuote': return <span className="discord-quote">{content}</span>;
    case 'br': case 'newline': return interactive ? <br /> : ' ';
    case 'url': case 'link':
      return interactive && typeof node.target === 'string' && /^https?:\/\//i.test(node.target)
        ? <a href={node.target} target="_blank" rel="noreferrer">{content}</a>
        : content;
    default: return content;
  }
}

function renderNodes(nodes: Node[], emojiIds: DiscordEmojiIds, interactive: boolean) {
  return nodes.map((node, i) => <Fragment key={i}>{renderNode(node, emojiIds, interactive)}</Fragment>);
}

export default function CommunityTagText({ labels, emojiIds, interactive = false }: {
  labels: string[]; emojiIds: DiscordEmojiIds; interactive?: boolean;
}) {
  return <span className="discord-tag-text">{labels.map((label, index) => <Fragment key={index}>
    {index > 0 && ' · '}
    {renderNodes(parse(label), emojiIds, interactive)}
  </Fragment>)}</span>;
}
