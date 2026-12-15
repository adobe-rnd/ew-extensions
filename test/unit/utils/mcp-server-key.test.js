import { expect } from '@esm-bundle/chai';
import { mcpServerKeyError, suggestMcpServerKey } from '../../../blocks/skills/utils/mcp-server-key.js';

describe('mcpServerKeyError', () => {
  it('accepts letters, numbers, hyphens and underscores', () => {
    ['github', 'test-server', 'my_mcp_2', 'AEM'].forEach((key) => {
      expect(mcpServerKeyError(key), key).to.equal('');
    });
  });

  it('leaves empty names to the caller\'s "required" check', () => {
    expect(mcpServerKeyError('')).to.equal('');
    expect(mcpServerKeyError('   ')).to.equal('');
    expect(mcpServerKeyError(undefined)).to.equal('');
  });

  it('ignores surrounding whitespace, which callers trim', () => {
    expect(mcpServerKeyError('  github  ')).to.equal('');
  });

  it('rejects spaces and other characters, suggesting a valid name', () => {
    const error = mcpServerKeyError('Test server');
    expect(error).to.include('no spaces');
    expect(error).to.include('Try "Test-server"');
    expect(mcpServerKeyError('my.mcp')).to.include('Try "my-mcp"');
    expect(mcpServerKeyError('a/b')).to.not.equal('');
  });

  it('omits the suggestion when nothing valid is left', () => {
    const error = mcpServerKeyError('!!!');
    expect(error).to.not.equal('');
    expect(error).to.not.include('Try');
  });
});

describe('suggestMcpServerKey', () => {
  it('replaces runs of invalid characters with one hyphen and trims hyphens', () => {
    expect(suggestMcpServerKey('Test server')).to.equal('Test-server');
    expect(suggestMcpServerKey(' my  cool / server! ')).to.equal('my-cool-server');
    expect(suggestMcpServerKey('ok_name')).to.equal('ok_name');
  });
});
