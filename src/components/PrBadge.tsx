import React from 'react';
import { Link, Text } from '../ink.js';
type Props = {
  number: number;
  url: string;
  bold?: boolean;
};
export function PrBadge({ number, url, bold }: Props) {
  const dimColor = !bold;
  return <Text>
      <Text dimColor={dimColor}>PR</Text>{' '}
      <Link url={url} fallback={<Text dimColor={dimColor} bold={bold}>#{number}</Text>}>
        <Text dimColor={dimColor} underline={true} bold={bold}>#{number}</Text>
      </Link>
    </Text>;
}
