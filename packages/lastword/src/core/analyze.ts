import { type Node, cleanJsxText, parseSource, walk } from './ast.js';
import type { SourceRange } from '../shared/protocol.js';
import { stampableName } from './stamp.js';

export type { SourceRange };

/** A piece of fixed text written in source. */
export interface Literal {
  /** The text as it reaches the page. */
  value: string;
  range: SourceRange;
  kind: 'jsx-text' | 'string' | 'template' | 'markdown';
  /** For a string that is a JSX attribute value, the attribute's name. */
  attribute?: string;
}

/** A template literal with holes, such as `${count} projects`. */
export interface Template {
  /** The fixed parts, in order. There is one more of these than there are holes. */
  quasis: string[];
  range: SourceRange;
}

export interface ElementChild {
  kind: 'text' | 'expression' | 'element';
  /** For text, the string React renders. */
  value?: string;
  range: SourceRange;
}

export interface ElementAttribute {
  name: string;
  value: string;
  /** The range of the string, quotes included. */
  range: SourceRange;
}

export interface ElementInfo {
  /** The tag or component name as written, such as `h1`, `Card` or `motion.div`. */
  tag: string;
  /** True for a component, false for a host element such as `div`. */
  component: boolean;
  range: SourceRange;
  children: ElementChild[];
  /** Attributes whose value is a fixed string. */
  attributes: ElementAttribute[];
}

export interface FileAnalysis {
  literals: Literal[];
  templates: Template[];
  /** Stamped elements keyed by `line:column` of their opening `<`. */
  elements: Map<string, ElementInfo>;
}

/** Attributes whose values are never copy. */
export const NON_COPY_ATTRIBUTES = /^(class|className|id|href|src|srcSet|key|type|name|htmlFor|for|style|rel|target|role|method|action|lang|dir|viewBox|d|fill|stroke|xmlns|width|height|data-.*|on[A-Z].*)$/;

/** Where a node is written in a file. */
export function rangeOf(node: Node, file: string): SourceRange {
  return {
    file,
    start: node.start,
    end: node.end,
    line: node.loc.start.line,
    column: node.loc.start.column + 1,
    endLine: node.loc.end.line,
    endColumn: node.loc.end.column + 1,
  };
}

/** Collects the fixed text and the host elements of one source file. */
export function analyzeSource(code: string, file: string): FileAnalysis | null {
  const program = parseSource(code, file);
  if (!program) return null;

  const analysis: FileAnalysis = { literals: [], templates: [], elements: new Map() };

  walk(program, (node, parent, key) => {
    switch (node.type) {
      case 'JSXText': {
        const value = cleanJsxText(node.value as string);
        if (value.trim()) analysis.literals.push({ value, range: rangeOf(node, file), kind: 'jsx-text' });
        break;
      }
      case 'StringLiteral': {
        if (!parent) break;
        const value = node.value as string;
        if (!value.trim()) break;
        if (isCodeString(parent, key)) break;
        const literal: Literal = { value, range: rangeOf(node, file), kind: 'string' };
        if (parent.type === 'JSXAttribute') {
          const attribute = String((parent.name as Node).name);
          if (NON_COPY_ATTRIBUTES.test(attribute)) break;
          literal.attribute = attribute;
        }
        analysis.literals.push(literal);
        break;
      }
      case 'TemplateLiteral': {
        if (parent?.type === 'TaggedTemplateExpression') break;
        const quasis = (node.quasis as Node[]).map((quasi) => {
          const value = quasi.value as { cooked?: string | null; raw: string };
          return value.cooked ?? value.raw;
        });
        if (quasis.length === 1) {
          if (quasis[0].trim()) {
            analysis.literals.push({ value: quasis[0], range: rangeOf(node, file), kind: 'template' });
          }
        } else if (quasis.some((part) => part.trim())) {
          analysis.templates.push({ quasis, range: rangeOf(node, file) });
        }
        break;
      }
      case 'JSXElement': {
        const opening = node.openingElement as Node;
        const tag = stampableName(opening.name as Node);
        if (!tag) break;
        const children: ElementChild[] = [];
        for (const child of node.children as Node[]) {
          if (child.type === 'JSXText') {
            const value = cleanJsxText(child.value as string);
            if (value) children.push({ kind: 'text', value, range: rangeOf(child, file) });
          } else if (child.type === 'JSXExpressionContainer') {
            const expression = child.expression as Node;
            const fixed = fixedString(expression);
            if (fixed !== null) {
              children.push({ kind: 'text', value: fixed, range: rangeOf(expression, file) });
            } else if (expression.type !== 'JSXEmptyExpression') {
              children.push({ kind: 'expression', range: rangeOf(child, file) });
            }
          } else {
            children.push({ kind: 'element', range: rangeOf(child, file) });
          }
        }
        const attributes: ElementAttribute[] = [];
        for (const attribute of opening.attributes as Node[]) {
          if (attribute.type !== 'JSXAttribute') continue;
          const name = attribute.name as Node;
          if (name.type !== 'JSXIdentifier' || NON_COPY_ATTRIBUTES.test(name.name as string)) continue;
          let valueNode = attribute.value as Node | null;
          if (valueNode?.type === 'JSXExpressionContainer') valueNode = valueNode.expression as Node;
          const value = valueNode ? fixedString(valueNode) : null;
          if (value === null || !valueNode) continue;
          attributes.push({ name: name.name as string, value, range: rangeOf(valueNode, file) });
        }
        const { line, column } = opening.loc.start;
        analysis.elements.set(`${line}:${column + 1}`, {
          tag,
          component: !/^[a-z][^.]*$/.test(tag),
          range: rangeOf(node, file),
          children,
          attributes,
        });
        break;
      }
    }
  });

  return analysis;
}

/**
 * Returns the text of a string literal or a template literal without holes, or null for anything else.
 * Unlike `stringValue`, a template whose escapes make no text is taken as it is written: it can be found,
 * and `write.ts` then declines to write it.
 */
function fixedString(node: Node): string | null {
  if (node.type === 'StringLiteral') return node.value as string;
  if (node.type === 'TemplateLiteral' && (node.quasis as Node[]).length === 1) {
    const value = (node.quasis as Node[])[0].value as { cooked?: string | null; raw: string };
    return value.cooked ?? value.raw;
  }
  return null;
}

/** True for strings that are part of the program rather than text for a reader. */
function isCodeString(parent: Node, key: string | null): boolean {
  switch (parent.type) {
    case 'ImportDeclaration':
    case 'ExportNamedDeclaration':
    case 'ExportAllDeclaration':
    case 'ImportExpression':
    case 'TSLiteralType':
    case 'TSImportType':
    case 'TSExternalModuleReference':
    case 'TSModuleDeclaration':
    case 'TSEnumMember':
    case 'ImportAttribute':
    case 'ExpressionStatement':
      return true;
    case 'ObjectProperty':
    case 'ObjectMethod':
    case 'ClassProperty':
    case 'ClassMethod':
    case 'TSPropertySignature':
      return key === 'key';
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return key === 'property';
    case 'CallExpression': {
      // `require('./x')`. A dynamic `import('./x')` is an `ImportExpression`, above.
      const callee = parent.callee as Node;
      return callee.type === 'Identifier' && callee.name === 'require';
    }
    default:
      return false;
  }
}
