import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ContentBlocksComponent, GlassPanelComponent } from '@rodasoft/ui';
import { POLICY_DRAFTS, policyBlocks } from '../../core/site-placeholders';

/** HU-WEB-17 · Purchase, shipping and privacy policies. The texts are drafts until the client approves them. */
@Component({
  selector: 'rs-policies-page',
  imports: [ContentBlocksComponent, GlassPanelComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './policies.page.html',
  styleUrls: ['../content-page.scss', './policies.page.scss'],
})
export class PoliciesPage {
  protected readonly policies = POLICY_DRAFTS.map((policy) => ({ ...policy, blocks: policyBlocks(policy) }));
}
